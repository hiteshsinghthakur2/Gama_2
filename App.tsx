
import React, { useState, useEffect, useMemo } from 'react';
import { 
  Invoice, 
  InvoiceStatus, 
  Quotation,
  QuotationStatus,
  DeliveryChallan,
  DeliveryChallanStatus,
  Lead, 
  LeadStatus, 
  Client, 
  UserBusinessProfile,
  AppUser
, Note} from "./types";
import LZString from 'lz-string';
import { DocumentSigner } from './components/DocumentSigner';
import { INITIAL_USER_PROFILE, INDIAN_STATES } from './constants';
import { StorageService } from './services/StorageService';
import Dashboard from './components/Dashboard';
import InvoiceList from './components/InvoiceList';
import InvoiceForm from './components/InvoiceForm';
import QuotationList from './components/QuotationList';
import DeliveryChallanList from './components/DeliveryChallanList';
import LeadBoard from './components/LeadBoard';
import ClientList from './components/ClientList';
import Sidebar from './components/Sidebar';
import Settings from './components/Settings';
import Notes from './components/Notes';
import SharedDaddysNote from './components/SharedDaddysNote';
import Login from './components/Login';
import UserManagement from './components/UserManagement';
import UserProfile from './components/UserProfile';
import ExportInvoicesModal from './components/ExportInvoicesModal';
import { parseInvoiceFromImage, parseBankStatementFromImage } from './services/geminiService';
import { calculateDocumentTotal } from './services/Calculations';
import Tools from './components/Tools';
import { PurchaseArchive } from './components/PurchaseArchive';
import { getAccessToken, uploadBackupToDrive } from './services/GoogleDriveService';
import { generateMasterBackupBlob } from './services/BackupService';
import { TrashView } from "./components/TrashView";
import { TrashStorageService, DeletedItem } from "./services/TrashStorageService";
import { PurchaseStorageService } from "./services/PurchaseStorageService";

const STORAGE_KEYS = {
  INVOICES: 'bos_cloud_invoices',
  QUOTATIONS: 'bos_cloud_quotations',
  DELIVERY_CHALLANS: 'bos_cloud_delivery_challans',
  LEADS: 'bos_cloud_leads',
  CLIENTS: 'bos_cloud_clients',
  PROFILE: 'bos_cloud_user_profile',
  NOTES: 'bos_cloud_notes',
  USERS: 'bos_cloud_users'
};

const App: React.FC = () => {
  const [isSignRoute, setIsSignRoute] = useState(false);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('sign_challan')) {
        setIsSignRoute(true);
    }
    
    if (urlParams.has('receive_signature')) {
        const docId = urlParams.get('id');
        const sigCompressed = urlParams.get('sig');
        // We defer applying the signature until deliveryChallans are loaded.
        // It's handled by another effect below
    }
  }, []);

  // Handle signature reception when challans load


  const [activeTab, setActiveTab] = useState<'dashboard' | 'invoices' | 'quotations' | 'delivery-challans' | 'leads' | 'clients' | 'tools' | 'purchases' | 'notes' | 'settings' | 'users' | 'my-profile' | 'trash'>('dashboard');
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [syncState, setSyncState] = useState(StorageService.getSyncInfo());
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isUploadingBill, setIsUploadingBill] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{current: number, total: number} | null>(null);

  // --- Auto Backup ---
  useEffect(() => {
    if (isLoading) return; // Wait until initial data is loaded
    const checkAndRunDailyBackup = async () => {
      try {
        const token = await getAccessToken();
        if (!token) return; // No token, no backup

        const today = new Date().toISOString().split('T')[0];
        const lastBackup = localStorage.getItem('bos_cloud_last_drive_backup_date');

        if (lastBackup !== today) {
          // It's a new day, run backup!
          console.log("Running daily Google Drive Backup...");
          const blob = generateMasterBackupBlob();
          const filename = `CraftDaddy_Master_Backup_${today}.xlsx`;
          await uploadBackupToDrive(blob, filename);
          localStorage.setItem('bos_cloud_last_drive_backup_date', today);
          console.log("Daily backup completed successfully!");
        }
      } catch (err) {
        console.error("Failed daily backup:", err);
      }
    };
    // Slight delay to not block the main render thread heavily at startup
    setTimeout(checkAndRunDailyBackup, 5000);
  }, [isLoading]);

  const [uploadConflicts, setUploadConflicts] = useState<{
    conflicting: { parsed: Quotation; existing: Quotation }[];
    strictlyNew: Quotation[];
    updatedClients: Client[];
    totalFiles: number;
    clientsChanged: boolean;
  } | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // --- Bank Statement Reconciliation State ---
  const statementInputRef = React.useRef<HTMLInputElement>(null);
  const [isReconciling, setIsReconciling] = useState(false);
  const [reconciliationData, setReconciliationData] = useState<{
    transactions: { id: string; date: string; description: string; amount: number; matchedInvoiceId: string | null }[];
  } | null>(null);
  
  // --- States ---
  const [currentUser, setCurrentUser] = useState<AppUser>({ id: 'admin-1', username: 'admin', password: '', role: 'admin' });
  const [users, setUsers] = useState<AppUser[]>([]);
  const [userProfile, setUserProfile] = useState<UserBusinessProfile>(INITIAL_USER_PROFILE);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [deliveryChallans, setDeliveryChallans] = useState<DeliveryChallan[]>([]);

  const processedSignatureRef = React.useRef<boolean>(false);

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.has('receive_signature') && !processedSignatureRef.current) {
        const docId = urlParams.get('id');
        const sigCompressed = urlParams.get('sig');
        if (docId && sigCompressed && deliveryChallans && !isLoading) {
            const dcExists = deliveryChallans.find(dc => dc.id === docId);
            if (!dcExists) {
                return;
            }
            processedSignatureRef.current = true;
            try {
                const sigRaw = sigCompressed.startsWith('data:image/')
                    ? sigCompressed
                    : LZString.decompressFromEncodedURIComponent(sigCompressed);
                if (!sigRaw) {
                    alert("The signature link appears to be invalid or was cut off by the messaging app. Please ask the sender to try again.");
                    window.history.replaceState({}, document.title, window.location.pathname);
                } else {
                    let finalSig = sigRaw;
                    let hasValidSignature = sigRaw.startsWith('data:image/');

                    // Handle vector data payload
                    if (sigRaw.startsWith('{')) {
                        hasValidSignature = false;
                        try {
                            const parsed = JSON.parse(sigRaw);
                            const rawLines = Array.isArray(parsed.l) ? parsed.l : [];
                            const normalizedLines: number[][][] = rawLines
                                .map((line: any) => {
                                    const pts = Array.isArray(line)
                                        ? line
                                        : line && Array.isArray(line.points)
                                        ? line.points
                                        : [];
                                    return pts
                                        .map((pt: any) =>
                                            Array.isArray(pt)
                                                ? [Number(pt[0]), Number(pt[1])]
                                                : pt && typeof pt.x === 'number' && typeof pt.y === 'number'
                                                ? [pt.x, pt.y]
                                                : null
                                        )
                                        .filter((pt: number[] | null): pt is number[] =>
                                            pt !== null && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1])
                                        );
                                })
                                .filter((line: number[][]) => line.length > 0);

                            if (parsed.v === 1 && normalizedLines.length > 0) {
                                const tempCanvas = document.createElement('canvas');
                                tempCanvas.width = Math.max(100, parsed.w || 400);
                                tempCanvas.height = Math.max(100, parsed.h || 200);
                                const ctx = tempCanvas.getContext('2d');
                                if (ctx) {
                                    ctx.strokeStyle = '#111827';
                                    ctx.lineWidth = 3;
                                    ctx.lineCap = 'round';
                                    ctx.lineJoin = 'round';

                                    let minX = tempCanvas.width;
                                    let minY = tempCanvas.height;
                                    let maxX = 0;
                                    let maxY = 0;

                                    normalizedLines.forEach((line) => {
                                        ctx.beginPath();
                                        line.forEach((pt, i) => {
                                            if (pt[0] < minX) minX = pt[0];
                                            if (pt[1] < minY) minY = pt[1];
                                            if (pt[0] > maxX) maxX = pt[0];
                                            if (pt[1] > maxY) maxY = pt[1];
                                            if (i === 0) ctx.moveTo(pt[0], pt[1]);
                                            else ctx.lineTo(pt[0], pt[1]);
                                        });
                                        if (line.length === 1) {
                                            ctx.arc(line[0][0], line[0][1], 1.5, 0, Math.PI * 2);
                                            ctx.fillStyle = '#111827';
                                            ctx.fill();
                                        } else {
                                            ctx.stroke();
                                        }
                                    });

                                    const pad = 12;
                                    minX = Math.max(0, minX - pad);
                                    minY = Math.max(0, minY - pad);
                                    maxX = Math.min(tempCanvas.width, maxX + pad);
                                    maxY = Math.min(tempCanvas.height, maxY + pad);
                                    const trimWidth = Math.max(1, maxX - minX);
                                    const trimHeight = Math.max(1, maxY - minY);

                                    const trimCanvas = document.createElement('canvas');
                                    trimCanvas.width = trimWidth;
                                    trimCanvas.height = trimHeight;
                                    const trimCtx = trimCanvas.getContext('2d');
                                    if (trimCtx) {
                                        trimCtx.drawImage(tempCanvas, minX, minY, trimWidth, trimHeight, 0, 0, trimWidth, trimHeight);
                                        finalSig = trimCanvas.toDataURL('image/png');
                                        hasValidSignature = true;
                                    }
                                }
                            }
                        } catch (e) {
                            console.error("Vector decode error", e);
                        }
                    }

                    if (!hasValidSignature) {
                        alert("This signature link did not contain a valid signature image. Please request a new signature.");
                        window.history.replaceState({}, document.title, window.location.pathname);
                        return;
                    }

                    let updated = false;
                    const updatedChallans = deliveryChallans.map(dc => {
                        if (dc.id === docId && dc.signatureUrl !== finalSig) {
                            updated = true;
                            return { ...dc, signatureUrl: finalSig };
                        }
                        return dc;
                    });

                    if (updated) {
                        setDeliveryChallans(updatedChallans);
                        setActiveTab('delivery-challans');
                        window.history.replaceState({}, document.title, window.location.pathname);
                        alert("Signature successfully received and attached to the Delivery Challan!");
                    } else {
                        if (dcExists.signatureUrl === finalSig) {
                            alert("This signature has already been attached to the Delivery Challan.");
                        } else {
                            alert("Failed to attach the signature due to an unknown mismatch.");
                        }
                        window.history.replaceState({}, document.title, window.location.pathname);
                    }
                }
            } catch (e) {
                console.error("Error saving signature", e);
                alert("Failed to read the signature data. The link may be broken.");
                window.history.replaceState({}, document.title, window.location.pathname);
            }
        }
    }
  }, [deliveryChallans, isLoading]);

  // Listen for delivery challan signature updates submitted in another tab on this browser
  useEffect(() => {
    const handleStorageUpdate = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.DELIVERY_CHALLANS && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          const nextData = parsed && typeof parsed === 'object' && 'data' in parsed ? parsed.data : parsed;
          if (Array.isArray(nextData)) {
            setDeliveryChallans(nextData);
          }
        } catch (err) {}
      }
    };
    window.addEventListener('storage', handleStorageUpdate);
    return () => window.removeEventListener('storage', handleStorageUpdate);
  }, []);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);

  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [editingQuotation, setEditingQuotation] = useState<Quotation | null>(null);
  const [editingDeliveryChallan, setEditingDeliveryChallan] = useState<DeliveryChallan | null>(null);
  const [editingClient, setEditingClient] = useState<Client | null>(null);

  // --- Sync Listener ---
  useEffect(() => {
    const handleSyncChange = () => setSyncState(StorageService.getSyncInfo());
    window.addEventListener('sync-status-change', handleSyncChange);
    return () => window.removeEventListener('sync-status-change', handleSyncChange);
  }, []);

  // --- Async Hydration ---
  useEffect(() => {
    const hydrate = async () => {
      setIsLoading(true);
      const [p, i, q, dc, l, c, u] = await Promise.all([
        StorageService.load(STORAGE_KEYS.PROFILE, INITIAL_USER_PROFILE),
        StorageService.load(STORAGE_KEYS.INVOICES, []),
        StorageService.load(STORAGE_KEYS.QUOTATIONS, []),
        StorageService.load(STORAGE_KEYS.DELIVERY_CHALLANS, []),
        StorageService.load(STORAGE_KEYS.LEADS, []),
        StorageService.load(STORAGE_KEYS.CLIENTS, []),
        StorageService.load(STORAGE_KEYS.USERS, [])
      ]);
      
      setUserProfile(p);
      // Migrate existing documents to have clientDetails permanently
      const migrateDocs = (docs: any[], clientsList: Client[]) => docs.map((d: any) => d.clientDetails ? d : { ...d, clientDetails: clientsList.find(c => c.id === d.clientId) || null });
      
      let loadedClients = [...(c || [])];
      
      const recoveredMap = new Map<string, Client>();
      loadedClients.forEach(client => recoveredMap.set(client.id, client));

      const extract = (docs: any[]) => {
          docs.forEach(doc => {
              if (doc.clientDetails && !recoveredMap.has(doc.clientDetails.id)) {
                  recoveredMap.set(doc.clientDetails.id, doc.clientDetails);
              }
          });
      };
      
      extract(i);
      extract(q);
      extract(dc);

      if (recoveredMap.size > loadedClients.length) {
          loadedClients = Array.from(recoveredMap.values());
          StorageService.save(STORAGE_KEYS.CLIENTS, loadedClients);
      }

      setInvoices(migrateDocs(i, loadedClients) as Invoice[]);
      setQuotations(migrateDocs(q, loadedClients) as Quotation[]);
      setDeliveryChallans(migrateDocs(dc, loadedClients) as DeliveryChallan[]);
      setLeads(l.length ? l : [
        { id: 'lead-1', name: 'John Doe', company: 'Nexus Inc', value: 50000, status: LeadStatus.NEW, createdAt: '2024-05-15' },
        { id: 'lead-2', name: 'Jane Smith', company: 'Global SCM', value: 120000, status: LeadStatus.PROPOSAL, createdAt: '2024-05-14' },
      ]);
      setClients(loadedClients.length ? loadedClients : [
        { 
          id: 'client-1', 
          name: 'Nexus Inc', 
          email: 'billing@nexus.com', 
          gstin: '27AADCN1234F1Z1',
          address: { street: '123 Tech Park', city: 'Mumbai', state: 'Maharashtra', stateCode: '27', pincode: '400001', country: 'India' }
        }
      ]);
      
      const defaultUsers: AppUser[] = [
        { id: 'admin-1', username: 'admin', password: 'password', role: 'admin' }
      ];
      setUsers(u.length ? u : defaultUsers);
      
      setIsLoading(false);
    };
    
    if (currentUser) {
      hydrate();
    }
  }, []); // Run once on mount

  // --- Auth Listener ---
  useEffect(() => {
    // Local auth doesn't need a listener.
    // If we want to check local storage, we already do it in the initial state.
  }, []);

  // --- Persistence Effects ---
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.USERS, users); }, [users, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.INVOICES, invoices); }, [invoices, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.QUOTATIONS, quotations); }, [quotations, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.DELIVERY_CHALLANS, deliveryChallans); }, [deliveryChallans, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.LEADS, leads); }, [leads, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.CLIENTS, clients); }, [clients, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.PROFILE, userProfile); }, [userProfile, isLoading, isSignRoute]);
  useEffect(() => { if (!isLoading && !isSignRoute) StorageService.save(STORAGE_KEYS.NOTES, notes); }, [notes, isLoading, isSignRoute]);

  // --- Helper to initialize placeOfSupply correctly based on first client ---
  const getInitialPlaceOfSupply = (clientId: string) => {
    const client = clients.find(c => c.id === clientId);
    if (!client) return `${userProfile.address.state} (${userProfile.address.stateCode})`;
    
    let code = '';
    if (client.gstin && client.gstin.length >= 2) {
        code = client.gstin.substring(0, 2);
    } else if (client.address && client.address.stateCode) {
        code = client.address.stateCode;
    }
    const stateObj = INDIAN_STATES.find(s => s.code === code);
    const name = stateObj ? stateObj.name : client.address?.state;
    if (name && code) return `${name} (${code})`;
    if (name) return name;
    return `${userProfile.address.state} (${userProfile.address.stateCode})`;
  };

  // --- Handlers ---
  const handleSaveInvoice = (invoice: Invoice) => {
    // Enrich with client snapshot to ensure history is preserved even if client is deleted
    const clientSnapshot = clients.find(c => c.id === invoice.clientId) || invoice.clientDetails;
    const invoiceToSave = { ...invoice, clientDetails: clientSnapshot };

    setInvoices(prev => {
      const exists = prev.find(inv => inv.id === invoiceToSave.id);
      if (!exists && userProfile.invoiceSequence) {
        setUserProfile(p => ({
          ...p,
          invoiceSequence: {
            ...p.invoiceSequence!,
            nextNumber: p.invoiceSequence!.nextNumber + 1
          }
        }));
      }
      return exists ? prev.map(inv => inv.id === invoiceToSave.id ? invoiceToSave : inv) : [invoiceToSave, ...prev];
    });
    setEditingInvoice(null);
  };

  const handleUpdateInvoiceComment = (id: string, comment: string) => {
    setInvoices(prev => prev.map(inv => inv.id === id ? { ...inv, comment } : inv));
  };

  const handleUpdateQuotationComment = (id: string, comment: string) => {
    setQuotations(prev => prev.map(qt => qt.id === id ? { ...qt, comment } : qt));
  };

  const handleUpdateChallanComment = (id: string, comment: string) => {
    setDeliveryChallans(prev => prev.map(dc => dc.id === id ? { ...dc, comment } : dc));
  };

  const pastItems = useMemo(() => {
    const allItems: any[] = [];
    const addItems = (docs: any[]) => {
      docs.forEach(doc => {
        if (doc.items && Array.isArray(doc.items)) {
          doc.items.forEach((item: any) => {
            if (item.description) {
              allItems.push(item);
            }
          });
        }
      });
    };
    addItems(invoices);
    addItems(quotations);
    addItems(deliveryChallans);
    
    const uniqueItems: any[] = [];
    const seen = new Set();
    for (let i = allItems.length - 1; i >= 0; i--) {
        const item = allItems[i];
        const key = item.description.toLowerCase().trim();
        if (!seen.has(key)) {
            seen.add(key);
            uniqueItems.push(item);
        }
    }
    return uniqueItems;
  }, [invoices, quotations, deliveryChallans]);

  const handleUpdateInvoiceStatus = (id: string, status: InvoiceStatus, paymentReference?: string, paymentDate?: string) => {
    setInvoices(prev => prev.map(inv => inv.id === id ? { ...inv, status, paymentReference, paymentDate } : inv));
  };

  const handleDeleteInvoice = async (id: string) => {
    if (window.confirm('Delete this invoice?')) {
      const inv = invoices.find(i => i.id === id);
      if (inv) {
        await TrashStorageService.moveToTrash({ type: 'invoice', data: inv, summary: 'Invoice ' + inv.number, originalId: inv.id });
        setInvoices(prev => prev.filter(i => i.id !== id));
      }
    }
  };

  const handleDeleteQuotation = async (id: string) => {
    if (window.confirm('Delete this quotation?')) {
      const q = quotations.find(i => i.id === id);
      if (q) {
        await TrashStorageService.moveToTrash({ type: 'quotation', data: q, summary: 'Quotation ' + q.number, originalId: q.id });
        setQuotations(prev => prev.filter(i => i.id !== id));
      }
    }
  };

  const handleDeleteDeliveryChallan = async (id: string) => {
    if (window.confirm('Delete this delivery challan?')) {
      const dc = deliveryChallans.find(i => i.id === id);
      if (dc) {
        await TrashStorageService.moveToTrash({ type: 'delivery_challan', data: dc, summary: 'Challan ' + dc.number, originalId: dc.id });
        setDeliveryChallans(prev => prev.filter(i => i.id !== id));
      }
    }
  };

  const handleDeleteClient = async (id: string) => {
    if (window.confirm('Delete this client?')) {
      const c = clients.find(i => i.id === id);
      if (c) {
        await TrashStorageService.moveToTrash({ type: 'client', data: c, summary: 'Client ' + c.name, originalId: c.id });
        setClients(prev => prev.filter(i => i.id !== id));
      }
    }
  };


  const handleSaveQuotation = (quotation: Quotation) => {
    const clientSnapshot = clients.find(c => c.id === quotation.clientId) || quotation.clientDetails;
    const quotationToSave = { ...quotation, clientDetails: clientSnapshot };

    setQuotations(prev => {
      const exists = prev.find(q => q.id === quotationToSave.id);
      if (!exists && userProfile.quotationSequence) {
        setUserProfile(p => ({
          ...p,
          quotationSequence: {
            ...p.quotationSequence!,
            nextNumber: p.quotationSequence!.nextNumber + 1
          }
        }));
      }
      return exists ? prev.map(q => q.id === quotationToSave.id ? quotationToSave : q) : [quotationToSave, ...prev];
    });
    setEditingQuotation(null);
  };

  const handleSaveDeliveryChallan = (challan: DeliveryChallan) => {
    const clientSnapshot = clients.find(c => c.id === challan.clientId) || challan.clientDetails;
    const challanToSave = { ...challan, clientDetails: clientSnapshot };

    setDeliveryChallans(prev => {
      const exists = prev.find(dc => dc.id === challanToSave.id);
      if (!exists && userProfile.challanSequence) {
        setUserProfile(p => ({
          ...p,
          challanSequence: {
            ...p.challanSequence!,
            nextNumber: p.challanSequence!.nextNumber + 1
          }
        }));
      }
      return exists ? prev.map(dc => dc.id === challanToSave.id ? challanToSave : dc) : [challanToSave, ...prev];
    });
    setEditingDeliveryChallan(null);
  };

  const handleSaveClient = (client: Client) => {
    setClients(prev => {
      const exists = prev.find(c => c.id === client.id);
      return exists ? prev.map(c => c.id === client.id ? client : c) : [client, ...prev];
    });
  };

  const handleConvertToInvoice = (source: Quotation | DeliveryChallan) => {
    let newNumber = `CD${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;
    if (userProfile.invoiceSequence) {
      const seq = userProfile.invoiceSequence;
      const paddedNumber = seq.nextNumber.toString().padStart(seq.padding || 0, '0');
      newNumber = `${seq.prefix || ''}${seq.suffix || ''}${paddedNumber}`;
    }

    const newInvoice: Invoice = {
      id: `inv-${Date.now()}`,
      number: newNumber,
      date: new Date().toISOString().split('T')[0],
      dueDate: ('validUntil' in source ? source.validUntil : undefined) || '',
      poNumber: '',
      status: InvoiceStatus.DRAFT,
      clientId: source.clientId,
      clientDetails: source.clientDetails,
      items: source.items.map(item => ({...item})),
      notes: source.notes,
      terms: source.terms || userProfile.defaultInvoiceTerms || '1. Subject to local jurisdiction.\n2. Payment within due date.',
      placeOfSupply: source.placeOfSupply,
      bankDetails: ('bankDetails' in source ? source.bankDetails : undefined) || undefined,
      customFields: source.customFields || [],
      discountType: ('discountType' in source ? source.discountType : undefined),
      discountValue: ('discountValue' in source ? source.discountValue : undefined),
      additionalCharges: source.additionalCharges,
      roundOff: ('roundOff' in source ? source.roundOff : undefined),
      showBankDetails: ('showBankDetails' in source ? source.showBankDetails : undefined)
    };

    setActiveTab('invoices');
    setEditingInvoice(newInvoice);
    setEditingQuotation(null);
    setEditingDeliveryChallan(null);
  };

  const handleConvertToDeliveryChallan = (invoice: Invoice) => {
    let newNumber = `DC${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;
    if (userProfile.challanSequence) {
      const seq = userProfile.challanSequence;
      const paddedNumber = seq.nextNumber.toString().padStart(seq.padding || 0, '0');
      newNumber = `${seq.prefix || ''}${seq.suffix || ''}${paddedNumber}`;
    }

    const newChallan: DeliveryChallan = {
      id: `dc-${Date.now()}`,
      number: newNumber,
      date: new Date().toISOString().split('T')[0],
      status: DeliveryChallanStatus.DRAFT,
      clientId: invoice.clientId,
      clientDetails: invoice.clientDetails,
      showAmountDetails: true,
      items: invoice.items.map(item => ({...item})),
      placeOfSupply: invoice.placeOfSupply,
      terms: invoice.terms || userProfile.defaultChallanTerms || '1. Goods once sold will not be taken back.\n2. Subject to local jurisdiction.'
    };

    setActiveTab('delivery-challans');
    setEditingDeliveryChallan(newChallan);
    setEditingInvoice(null);
  };

  const handleUploadBill = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploadingBill(true);
    setUploadProgress({ current: 0, total: files.length });
    
    let strictlyNew: Quotation[] = [];
    let conflicting: { parsed: Quotation; existing: Quotation }[] = [];
    let updatedClients = [...clients];
    let clientsChanged = false;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setUploadProgress({ current: i + 1, total: files.length });
      
      try {
        const base64Data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve((reader.result as string).split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });

        const parseResult = await parseInvoiceFromImage(base64Data, file.type);
        
        if (parseResult && parseResult.success) {
          const parsedData = parseResult.data;
          
          const normalizeString = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

          let clientId = '';

          if (parsedData.clientName) {
            const pName = normalizeString(parsedData.clientName);
            const pGstin = normalizeString(parsedData.clientGstin);
            const pPhone = normalizeString(parsedData.clientPhone);
            
            const addr = parsedData.clientAddress || {};
            const pStreet = normalizeString(addr.street);
            const pCity = normalizeString(addr.city);

            let matchedClient = updatedClients.find(c => {
               const cName = normalizeString(c.name);
               const cGstin = normalizeString(c.gstin);
               const cPhone = normalizeString(c.phone);
               const cStreet = normalizeString(c.address?.street);
               const cCity = normalizeString(c.address?.city);
               
               if (cName !== pName) return false;
               if (pGstin && cGstin && pGstin !== cGstin) return false;
               if (pPhone && cPhone && pPhone !== cPhone) return false;
               
               if (pStreet && cStreet && !cStreet.includes(pStreet.substring(0, 10)) && !pStreet.includes(cStreet.substring(0, 10))) return false;
               if (pCity && cCity && pCity !== cCity) return false;

               return true;
            });

            if (matchedClient) {
              clientId = matchedClient.id;
            } else {
              let finalStreet = typeof addr === 'string' ? addr : addr.street || '';
              
              const newClient: Client = {
                id: `client-${Date.now()}-${i}`,
                name: parsedData.clientName,
                email: parsedData.clientEmail || '',
                phone: parsedData.clientPhone || '',
                address: {
                  street: finalStreet,
                  city: addr.city || '',
                  state: addr.state || parsedData.placeOfSupply || '',
                  stateCode: '',
                  pincode: addr.pincode || '',
                  country: addr.country || 'India'
                },
                gstin: parsedData.clientGstin || '',
                pan: parsedData.clientPan || ''
              };
              
              if (parsedData.clientRegistered && !newClient.gstin) {
                 newClient.customFields = [{ label: 'Status', value: 'Registered (GSTIN Missing)' }];
              } else if (!parsedData.clientRegistered && !newClient.gstin) {
                 newClient.customFields = [{ label: 'Status', value: 'Non-Registered' }];
              }

              updatedClients.push(newClient);
              clientId = newClient.id;
              clientsChanged = true;
            }
          }

          if (!clientId) {
            const unknownClient: Client = {
              id: `client-unknown-${Date.now()}-${i}`,
              name: 'Unknown Client',
              email: '',
              address: { street: '', city: '', state: '', stateCode: '', pincode: '', country: 'India' }
            };
            updatedClients.push(unknownClient);
            clientId = unknownClient.id;
            clientsChanged = true;
          }

          const parsedNumber = parsedData.number;
          const newNumber = parsedNumber || `CD${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;

          const newInvoice: Quotation = {
            id: `qt-${Date.now()}-${i}`,
            number: newNumber,
            date: parsedData.date || new Date().toISOString().split('T')[0],
            validUntil: parsedData.dueDate || '',
            status: QuotationStatus.DRAFT,
            clientId: clientId,
            clientDetails: updatedClients.find(c => c.id === clientId),
            items: parsedData.items && parsedData.items.length > 0 ? parsedData.items.map((item: any, index: number) => ({
              id: `item-${Date.now()}-${i}-${index}`,
              description: item.description || '',
              hsn: item.hsn || '',
              qty: item.qty || 1,
              rate: item.rate || 0,
              taxRate: item.taxRate || 18
            })) : [{ id: '1', description: '', hsn: '', qty: 1, rate: 0, taxRate: 18 }],
            additionalCharges: parsedData.additionalCharges && parsedData.additionalCharges.length > 0 ? parsedData.additionalCharges.map((charge: any, index: number) => ({
              id: `charge-${Date.now()}-${i}-${index}`,
              label: charge.label || 'Additional Charge',
              amount: charge.amount || 0
            })) : undefined,
            placeOfSupply: parsedData.placeOfSupply || `${userProfile.address.state} (${userProfile.address.stateCode})`,
            bankDetails: userProfile.bankAccounts[0],
            terms: parsedData.termsAndConditions || userProfile.defaultQuotationTerms || 'Valid for 30 days.'
          };

          let existing;
          if (parsedNumber) {
            existing = quotations.find(inv => 
              inv.number.toLowerCase() === parsedNumber.toLowerCase() && 
              inv.clientId === clientId
            );
          }
          
          if (existing) {
            conflicting.push({ parsed: newInvoice, existing });
          } else {
            strictlyNew.push(newInvoice);
          }
        } else {
          console.warn(`Could not extract details from file: ${file.name}`);
          conflicting.push({ 
            parsed: { id: `err-${Date.now()}`, number: `Error: ${file.name}`, date: '', validUntil: '', status: QuotationStatus.DRAFT, clientId: '', items: [], placeOfSupply: '', bankDetails: userProfile.bankAccounts[0] } as Quotation, 
            existing: { id: `msg-${Date.now()}`, number: `Extraction Failed: ${parseResult?.error || 'Unknown error'}`, date: '', validUntil: '', status: QuotationStatus.DRAFT, clientId: '', items: [], placeOfSupply: '', bankDetails: userProfile.bankAccounts[0] } as Quotation
          });
        }
      } catch (error) {
        console.error(`Error processing file ${file.name}:`, error);
        conflicting.push({ 
            parsed: { id: `err-${Date.now()}`, number: `Error: ${file.name}`, date: '', validUntil: '', status: QuotationStatus.DRAFT, clientId: '', items: [], placeOfSupply: '', bankDetails: userProfile.bankAccounts[0] } as Quotation, 
            existing: { id: `msg-${Date.now()}`, number: `Processing Error: ${(error as any)?.message || error}`, date: '', validUntil: '', status: QuotationStatus.DRAFT, clientId: '', items: [], placeOfSupply: '', bankDetails: userProfile.bankAccounts[0] } as Quotation
        });
      }
    }

    if (conflicting.length > 0) {
      setUploadConflicts({ conflicting, strictlyNew, updatedClients, totalFiles: files.length, clientsChanged });
      setIsUploadingBill(false);
      setUploadProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return; 
    } else {
      finalizeUpload(strictlyNew, updatedClients, files.length, clientsChanged);
    }
  };

  const finalizeUpload = (invoicesToApply: Quotation[], newClients: Client[], filesCount: number, hasClientsChanged: boolean) => {
    if (invoicesToApply.length === 0 && filesCount > 0) {
      setIsUploadingBill(false);
      setUploadProgress(null);
      setUploadConflicts(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    let finalInvoices = [...quotations];
    
    invoicesToApply.forEach(inv => {
      const index = finalInvoices.findIndex(existing => existing.id === inv.id);
      if (index !== -1) {
        finalInvoices[index] = inv;
      } else {
        finalInvoices.unshift(inv);
      }
    });

    if (hasClientsChanged) {
      setClients(newClients);
      StorageService.save(STORAGE_KEYS.CLIENTS, newClients);
    }

    if (filesCount === 1 && invoicesToApply.length === 1) {
      setEditingQuotation(invoicesToApply[0]);
    } else if (invoicesToApply.length > 0) {
      setQuotations(finalInvoices);
      StorageService.save(STORAGE_KEYS.QUOTATIONS, finalInvoices);
      alert(`Successfully processed and saved ${invoicesToApply.length} quotations!`);
    }

    setIsUploadingBill(false);
    setUploadProgress(null);
    setUploadConflicts(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleResolveUploads = (action: 'skip' | 'update') => {
    if (!uploadConflicts) return;

    let invoicesToSave = [...uploadConflicts.strictlyNew];

    if (action === 'update') {
      const parsedToUpdate = uploadConflicts.conflicting
        .filter(c => !c.parsed.id.startsWith('err-')) // Don't save extraction errors
        .map(c => ({
          ...c.parsed,
          id: c.existing.id // Retain existing system ID so it replaces instead of prepends
      }));
      invoicesToSave = [...invoicesToSave, ...parsedToUpdate];
    }

    finalizeUpload(invoicesToSave, uploadConflicts.updatedClients, uploadConflicts.totalFiles, uploadConflicts.clientsChanged);
  };

  const handleUploadStatement = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    
    setIsReconciling(true);
    setUploadProgress({ current: 1, total: 1 });

    const file = files[0]; // Process one bank statement at a time
    const reader = new FileReader();

    reader.onload = async (event) => {
      const base64String = event.target?.result?.toString().split(',')[1];
      if (base64String) {
        const parseResult = await parseBankStatementFromImage(base64String, file.type);
        if (parseResult && parseResult.success && parseResult.data?.transactions) {
          
          const unpaidInvoices = invoices.filter(inv => inv.status !== InvoiceStatus.PAID);
          
          const transactions = parseResult.data.transactions.map((tx: any, idx: number) => {
             // Attempt auto-match by exactly matching the document total
             let matchedInvoiceId: string | null = null;
             
             // Look for an exact unpaid match
             const matchedInvoice = unpaidInvoices.find(inv => {
                const total = calculateDocumentTotal(inv);
                // Allow a tiny margin of error for floating points
                return Math.abs(total - tx.amount) < 0.1;
             });

             if (matchedInvoice) {
                matchedInvoiceId = matchedInvoice.id;
             }

             return {
                id: `tx-${Date.now()}-${idx}`,
                date: tx.date || '',
                description: tx.description || '',
                amount: typeof tx.amount === 'number' ? tx.amount : parseFloat(tx.amount?.toString() || '0'),
                matchedInvoiceId
             };
          });

          setReconciliationData({ transactions });
        } else {
          alert(`Failed to extract transactions: ${parseResult?.error || 'Unknown error'}`);
        }
      }
      setIsReconciling(false);
      setUploadProgress(null);
      if (statementInputRef.current) statementInputRef.current.value = '';
    };

    reader.onerror = () => {
      alert("Failed to read file.");
      setIsReconciling(false);
      setUploadProgress(null);
    };

    reader.readAsDataURL(file);
  };

  const renderContent = () => {
    if (isLoading) return (
      <div className="flex flex-col items-center justify-center h-full gap-4">
        <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
        <p className="text-gray-500 font-bold text-xs uppercase tracking-widest">Hydrating Cloud Data...</p>
      </div>
    );

    switch (activeTab) {
      case 'dashboard': return <Dashboard invoices={invoices} leads={leads} />;
      case 'invoices':
        if (editingInvoice) return <InvoiceForm pastItems={pastItems} mode="invoice" userProfile={userProfile} clients={clients} onSave={handleSaveInvoice} onCancel={() => setEditingInvoice(null)} initialData={editingInvoice} existingInvoices={invoices} onEditClient={(client) => { setEditingClient(client); setActiveTab('clients'); }} onSaveClient={handleSaveClient} />;
        return (
          <div className="p-4 md:p-6 lg:p-8">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <h1 className="text-xl md:text-2xl font-bold">Invoices</h1>
                <p className="text-xs md:text-sm text-gray-500">Manage billing for {userProfile.companyName}</p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                <input 
                  type="file" 
                  accept="image/*,application/pdf" 
                  className="hidden" 
                  ref={statementInputRef} 
                  onChange={handleUploadStatement} 
                />
                <button 
                  onClick={() => statementInputRef.current?.click()}
                  disabled={isReconciling}
                  className="w-full sm:w-auto bg-[#c5f5e8] text-emerald-900 border border-emerald-200 px-5 py-3 rounded-xl hover:bg-[#b0ecd9] transition font-bold shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isReconciling ? (
                    <div className="w-5 h-5 border-2 border-emerald-900 border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  )}
                  {isReconciling ? 'Checking Bank...' : 'Reconcile'}
                </button>
                <button 
                  onClick={() => setIsExportModalOpen(true)}
                  className="w-full sm:w-auto bg-white border border-gray-200 text-gray-700 px-5 py-3 rounded-xl hover:bg-gray-50 transition font-bold shadow-sm flex items-center justify-center gap-2"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                  Export
                </button>
                <button 
                  onClick={() => {
                    let newNumber = `CD${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;
                    
                    // Recommendation based on last invoice
                    if (invoices.length > 0) {
                      const lastInvoice = invoices[0]; // Assuming newest is first
                      const lastNumber = lastInvoice.number;
                      const match = lastNumber.match(/^(.*?)(\d+)$/);
                      if (match) {
                        const prefix = match[1];
                        const numberStr = match[2];
                        const nextNumber = (parseInt(numberStr) + 1).toString().padStart(numberStr.length, '0');
                        newNumber = prefix + nextNumber;
                      }
                    } else if (userProfile.invoiceSequence) {
                      const seq = userProfile.invoiceSequence;
                      const paddedNumber = seq.nextNumber.toString().padStart(seq.padding || 0, '0');
                      newNumber = `${seq.prefix || ''}${seq.suffix || ''}${paddedNumber}`;
                    }

                    setEditingInvoice({ 
                      id: `inv-${Date.now()}`, 
                      number: newNumber, 
                      date: new Date().toISOString().split('T')[0], 
                      dueDate: '', 
                      status: InvoiceStatus.DRAFT, 
                      clientId: clients[0]?.id || '', 
                      items: [{ id: '1', description: '', hsn: '', qty: 1, rate: 0, taxRate: 18 }],
                      placeOfSupply: getInitialPlaceOfSupply(clients[0]?.id || ''),
                      bankDetails: userProfile.bankAccounts[0],
                      terms: userProfile.defaultInvoiceTerms || '1. Subject to local jurisdiction.\n2. Payment within due date.'
                    });
                  }}
                  className="w-full sm:w-auto bg-indigo-600 text-white px-5 py-3 rounded-xl hover:bg-indigo-700 transition font-bold shadow-lg flex items-center justify-center gap-2"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                  New Invoice
                </button>
              </div>
            </div>
            <InvoiceList onUpdateComment={handleUpdateInvoiceComment} invoices={invoices} clients={clients} userProfile={userProfile} onEdit={setEditingInvoice} onDuplicate={(inv) => setInvoices([{...inv, id: `inv-${Date.now()}`, number: `COPY-${inv.number}`}, ...invoices])} onUpdateStatus={handleUpdateInvoiceStatus} onDelete={handleDeleteInvoice} onConvertToDeliveryChallan={handleConvertToDeliveryChallan} />
            <ExportInvoicesModal 
              isOpen={isExportModalOpen} 
              onClose={() => setIsExportModalOpen(false)} 
              invoices={invoices} 
              clients={clients} 
              userProfile={userProfile} 
            />
          </div>
        );
      case 'quotations':
        if (editingQuotation) return <InvoiceForm pastItems={pastItems} mode="quotation" userProfile={userProfile} clients={clients} onSave={handleSaveQuotation} onCancel={() => setEditingQuotation(null)} initialData={editingQuotation} onConvertToInvoice={handleConvertToInvoice} onEditClient={(client) => { setEditingClient(client); setActiveTab('clients'); }} onSaveClient={handleSaveClient} />;
        return (
          <div className="p-4 md:p-6 lg:p-8">
             <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <h1 className="text-xl md:text-2xl font-bold">Quotations</h1>
                <p className="text-xs md:text-sm text-gray-500">Estimates for {userProfile.companyName}</p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                <input 
                  type="file" 
                  accept="image/*,application/pdf" 
                  className="hidden" 
                  ref={fileInputRef} 
                  onChange={handleUploadBill} 
                  multiple
                />
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploadingBill}
                  className="w-full sm:w-auto bg-white border border-gray-200 text-gray-700 px-5 py-3 rounded-xl hover:bg-gray-50 transition font-bold shadow-sm flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isUploadingBill ? (
                    <div className="w-5 h-5 border-2 border-gray-500 border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                  )}
                  {isUploadingBill ? (uploadProgress ? `Processing ${uploadProgress.current}/${uploadProgress.total}...` : 'Processing...') : 'Upload Bill(s)'}
                </button>
                <button 
                  onClick={() => {
                  let newNumber = `QT${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;
                  if (userProfile.quotationSequence) {
                    const seq = userProfile.quotationSequence;
                    const paddedNumber = seq.nextNumber.toString().padStart(seq.padding || 0, '0');
                    newNumber = `${seq.prefix || ''}${seq.suffix || ''}${paddedNumber}`;
                  }
                  setEditingQuotation({ 
                    id: `qt-${Date.now()}`, 
                    number: newNumber, 
                    date: new Date().toISOString().split('T')[0], 
                    validUntil: '', 
                    status: QuotationStatus.DRAFT, 
                    clientId: clients[0]?.id || '', 
                    items: [{ id: '1', description: '', hsn: '', qty: 1, rate: 0, taxRate: 18 }],
                    placeOfSupply: getInitialPlaceOfSupply(clients[0]?.id || ''),
                    bankDetails: userProfile.bankAccounts[0],
                    terms: userProfile.defaultQuotationTerms || 'Valid for 30 days.'
                  });
                }}
                className="w-full sm:w-auto bg-indigo-600 text-white px-5 py-3 rounded-xl hover:bg-indigo-700 transition font-bold shadow-lg flex items-center justify-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                New Quotation
              </button>
            </div>
            </div>
            <QuotationList onUpdateComment={handleUpdateQuotationComment} quotations={quotations} clients={clients} userProfile={userProfile} onEdit={setEditingQuotation} onDuplicate={(qt) => setQuotations([{...qt, id: `qt-${Date.now()}`, number: `COPY-${qt.number}`}, ...quotations])} onUpdateStatus={(id, status) => setQuotations(prev => prev.map(q => q.id === id ? {...q, status} : q))} onDelete={handleDeleteQuotation} onConvertToInvoice={handleConvertToInvoice} />
          </div>
        );
      case 'delivery-challans':
        if (editingDeliveryChallan) return <InvoiceForm pastItems={pastItems} mode="delivery-challan" userProfile={userProfile} clients={clients} onSave={handleSaveDeliveryChallan} onCancel={() => setEditingDeliveryChallan(null)} initialData={editingDeliveryChallan} onConvertToInvoice={handleConvertToInvoice} onEditClient={(client) => { setEditingClient(client); setActiveTab('clients'); }} onSaveClient={handleSaveClient} />;
        return (
          <div className="p-4 md:p-6 lg:p-8">
             <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
              <div>
                <h1 className="text-xl md:text-2xl font-bold">Delivery Challans</h1>
                <p className="text-xs md:text-sm text-gray-500">Transport documents for {userProfile.companyName}</p>
              </div>
              <button 
                onClick={() => {
                  let newNumber = `DC${new Date().getFullYear()}${Math.floor(1000 + Math.random() * 9000)}`;
                  if (userProfile.challanSequence) {
                    const seq = userProfile.challanSequence;
                    const paddedNumber = seq.nextNumber.toString().padStart(seq.padding || 0, '0');
                    newNumber = `${seq.prefix || ''}${seq.suffix || ''}${paddedNumber}`;
                  }
                  setEditingDeliveryChallan({ 
                    id: `dc-${Date.now()}`, 
                    number: newNumber, 
                    date: new Date().toISOString().split('T')[0], 
                    status: DeliveryChallanStatus.DRAFT, 
                    clientId: clients[0]?.id || '', 
                    showAmountDetails: true,
                    items: [{ id: '1', description: '', hsn: '', qty: 1, rate: 0, taxRate: 18 }],
                    placeOfSupply: getInitialPlaceOfSupply(clients[0]?.id || ''),
                    terms: userProfile.defaultChallanTerms || '1. Goods once sold will not be taken back.\n2. Subject to local jurisdiction.'
                  });
                }}
                className="w-full sm:w-auto bg-indigo-600 text-white px-5 py-3 rounded-xl hover:bg-indigo-700 transition font-bold shadow-lg flex items-center justify-center gap-2"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                New Challan
              </button>
            </div>
            <DeliveryChallanList onUpdateComment={handleUpdateChallanComment} challans={deliveryChallans} clients={clients} userProfile={userProfile} onEdit={setEditingDeliveryChallan} onDuplicate={(dc) => setDeliveryChallans([{...dc, id: `dc-${Date.now()}`, number: `COPY-${dc.number}`}, ...deliveryChallans])} onUpdateStatus={(id, status) => setDeliveryChallans(prev => prev.map(dc => dc.id === id ? {...dc, status} : dc))} onDelete={handleDeleteDeliveryChallan} onConvertToInvoice={handleConvertToInvoice} />
          </div>
        );
      case 'leads': return <LeadBoard leads={leads} setLeads={setLeads} />;
      case 'clients': return (
        <ClientList 
          clients={clients} 
          onSave={handleSaveClient} 
          onDelete={handleDeleteClient} 
          activeClient={editingClient} 
          onClearActiveClient={() => {
            setEditingClient(null);
            if (editingInvoice) setActiveTab('invoices');
            else if (editingQuotation) setActiveTab('quotations');
            else if (editingDeliveryChallan) setActiveTab('delivery-challans');
          }}
          cancelLabel={editingInvoice ? "Back to Invoice" : editingQuotation ? "Back to Quotation" : editingDeliveryChallan ? "Back to Challan" : undefined}
        />
      );
      case 'tools': return <Tools invoices={invoices} clients={clients} userProfile={userProfile} />;
      case 'purchases': return (
        <div className="p-4 md:p-6 lg:p-8">
          <PurchaseArchive />
        </div>
      );
      case 'notes':
        return <Notes notes={notes} setNotes={setNotes} />;
      case 'settings': return <Settings profile={userProfile} onSave={setUserProfile} />;
      case 'users': return (
        <UserManagement 
          users={users} 
          onSaveUser={(user) => setUsers(prev => {
            const exists = prev.find(u => u.id === user.id);
            return exists ? prev.map(u => u.id === user.id ? user : u) : [...prev, user];
          })}
          onDeleteUser={(id) => setUsers(prev => prev.filter(u => u.id !== id))}
          currentUser={currentUser!}
        />
      );
      case 'trash': return <TrashView onRestore={(item) => {
    switch (item.type) {
      case 'invoice': setInvoices(prev => [...prev, item.data]); break;
      case 'quotation': setQuotations(prev => [...prev, item.data]); break;
      case 'delivery_challan': setDeliveryChallans(prev => [...prev, item.data]); break;
      case 'purchase': PurchaseStorageService.save(item.data); break;
      case 'client': setClients(prev => [...prev, item.data]); break;
      case 'lead': setLeads(prev => [...prev, item.data]); break;
    }
  }} />;
      case 'my-profile': return (
        <UserProfile
          currentUser={currentUser!}
          onUpdateUser={(updatedUser) => {
            setCurrentUser(updatedUser);
            setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
          }}
        />
      );
      default: return <Dashboard invoices={invoices} leads={leads} />;
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-screen items-center justify-center bg-gray-50">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-indigo-600"></div>
      </div>
    );
  }

  const urlParams = new URLSearchParams(window.location.search);
  const sharedNoteId = urlParams.get('sharedNote');
  if (sharedNoteId) {
    return <SharedDaddysNote noteId={sharedNoteId} />;
  }

  if (isSignRoute) {
    return <DocumentSigner />;
  }
  return (
    <div className="flex h-screen bg-gray-50 overflow-hidden relative print:h-auto print:overflow-visible print:block">
      {isSidebarOpen && <div className="fixed inset-0 bg-black/50 z-40 lg:hidden backdrop-blur-sm no-print" onClick={() => setIsSidebarOpen(false)} />}
      <div className={`fixed inset-y-0 left-0 z-50 transform lg:relative lg:translate-x-0 transition-transform duration-300 ${isSidebarOpen ? 'translate-x-0' : '-translate-x-full'} no-print`}>
        <Sidebar 
          activeTab={activeTab} 
          logoUrl={userProfile.logoUrl}
          companyName={userProfile.companyName}
          onTabChange={(tab) => { setActiveTab(tab); setEditingInvoice(null); setEditingQuotation(null); setEditingDeliveryChallan(null); setIsSidebarOpen(false); }} 
          onClose={() => setIsSidebarOpen(false)}
          syncState={syncState}
          currentUser={currentUser}
        />
      </div>
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden print:block">
        <header className="lg:hidden flex items-center justify-between p-4 bg-white border-b no-print">
          <div className="flex items-center gap-3">
             <button onClick={() => setIsSidebarOpen(true)} className="p-2 text-gray-600 hover:bg-gray-100 rounded-lg">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
             </button>
             <h2 className="font-black text-indigo-600 tracking-tighter uppercase">{userProfile.companyName}</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-gray-600">{currentUser.username}</span>
            <img src={userProfile.logoUrl || "https://picsum.photos/32/32"} className="w-8 h-8 rounded-full object-contain bg-gray-50" alt="Profile" />
          </div>
        </header>
        <main className="flex-1 overflow-y-auto print:block">{renderContent()}</main>

        {uploadConflicts && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full p-6 animate-in zoom-in-95 duration-200">
              <h3 className="text-xl font-bold text-gray-900 mb-2">Upload Report</h3>
              <p className="text-sm text-gray-500 mb-6 font-medium">Please review these issues encountered during your upload.</p>
              
              <div className="max-h-60 overflow-y-auto mb-6 custom-scrollbar border rounded-xl shadow-sm">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 text-gray-500 font-bold sticky top-0 border-b shadow-sm">
                    <tr>
                      <th className="p-3">File / Quotation #</th>
                      <th className="p-3">Client</th>
                      <th className="p-3">Issue Detected</th>
                      <th className="p-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {uploadConflicts.conflicting.map(c => {
                      const isError = c.parsed.id.startsWith('err-');
                      return (
                      <tr key={c.parsed.id} className="hover:bg-gray-50">
                        <td className="p-3 font-semibold text-gray-900">{isError ? c.parsed.number || 'Unknown File' : c.parsed.number}</td>
                        <td className="p-3 text-gray-600">{isError ? '-' : clients.find(client => client.id === c.parsed.clientId)?.name || c.parsed.clientId || 'Unknown'}</td>
                        <td className="p-3">
                          {isError ? (
                             <span className="bg-red-100 text-red-700 px-2 py-1 rounded text-xs font-bold line-clamp-2 max-w-xs" title={c.existing.number}>{c.existing.number}</span>
                          ) : (
                             <span className="bg-orange-100 text-orange-700 px-2 py-1 rounded text-xs font-bold">Duplicate Found</span>
                          )}
                        </td>
                        <td className={`p-3 text-right font-semibold text-xs uppercase tracking-wider ${isError ? 'text-red-500' : 'text-orange-600'}`}>
                           {isError ? 'SKIPPED' : 'WILL OVERWRITE'}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              
              <div className="flex justify-end gap-3 pt-2">
                <button 
                  onClick={() => handleResolveUploads('skip')}
                  className="px-5 py-2.5 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl font-bold transition"
                >
                  Skip Existing
                </button>
                <button 
                  onClick={() => handleResolveUploads('update')}
                  className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition"
                >
                  Update Existing
                </button>
              </div>
            </div>
          </div>
        )}

        {reconciliationData && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl shadow-2xl max-w-5xl w-full p-6 animate-in zoom-in-95 duration-200 flex flex-col max-h-[90vh]">
              <div className="flex justify-between items-center mb-6 shrink-0">
                 <div>
                   <h3 className="text-xl font-bold text-gray-900">Bank Statement Reconciliation</h3>
                   <p className="text-sm text-gray-500 font-medium">Map incoming bank deposits to your unpaid invoices.</p>
                 </div>
                 <button onClick={() => setReconciliationData(null)} className="text-gray-400 hover:text-gray-600">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                 </button>
              </div>
              
              <div className="min-h-0 flex-1 overflow-y-auto mb-6 custom-scrollbar border rounded-xl shadow-sm">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[#f8fafc] text-slate-500 font-bold sticky top-0 border-b shadow-sm z-10">
                    <tr>
                      <th className="p-3 w-1/4">Date & Desc</th>
                      <th className="p-3 w-1/6">Received</th>
                      <th className="p-3">Matched Unpaid Invoice</th>
                      <th className="p-3 w-[120px] text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {reconciliationData.transactions.length === 0 ? (
                       <tr><td colSpan={4} className="p-8 text-center text-gray-500 font-medium">No incoming transactions found on this statement.</td></tr>
                    ) : (
                       reconciliationData.transactions.map((tx, idx) => (
                         <tr key={tx.id} className="hover:bg-slate-50/50">
                           <td className="p-3">
                             <div className="font-bold text-gray-900">{tx.date}</div>
                             <div className="text-xs text-slate-500 truncate max-w-[200px]" title={tx.description}>{tx.description}</div>
                           </td>
                           <td className="p-3 font-mono font-bold text-emerald-600 whitespace-nowrap">
                             ₹{tx.amount.toLocaleString('en-IN', {minimumFractionDigits: 2})}
                           </td>
                           <td className="p-3">
                              <select 
                                className="w-full border border-gray-200 rounded-lg p-2 text-sm outline-none focus:border-indigo-500 bg-white"
                                value={tx.matchedInvoiceId || ''}
                                onChange={(e) => {
                                   const newId = e.target.value === '' ? null : e.target.value;
                                   setReconciliationData({
                                      transactions: reconciliationData.transactions.map(t => t.id === tx.id ? {...t, matchedInvoiceId: newId} : t)
                                   });
                                }}
                              >
                                 <option value="">-- No Match --</option>
                                 {invoices.filter(i => i.status !== InvoiceStatus.PAID).map(inv => {
                                    const client = clients.find(c => c.id === inv.clientId);
                                    const invTotal = calculateDocumentTotal(inv);
                                    return (
                                      <option key={inv.id} value={inv.id}>
                                         {inv.number} - {client?.name || 'Unknown'} (₹{invTotal.toLocaleString('en-IN', {minimumFractionDigits: 2})})
                                      </option>
                                    );
                                 })}
                              </select>
                           </td>
                           <td className="p-3 text-right">
                              {tx.matchedInvoiceId ? (
                                <button
                                   onClick={() => {
                                      // Apply payment
                                      const updatedInvoices = invoices.map(i => i.id === tx.matchedInvoiceId ? {...i, status: InvoiceStatus.PAID} : i);
                                      setInvoices(updatedInvoices);
                                      StorageService.save(STORAGE_KEYS.INVOICES, updatedInvoices);
                                      
                                      // Remove transaction from list once processed
                                      setReconciliationData({
                                         transactions: reconciliationData.transactions.filter(t => t.id !== tx.id)
                                      });
                                   }}
                                   className="bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-bold px-3 py-1.5 rounded-lg transition"
                                >
                                   Mark Paid
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Unlinked</span>
                              )}
                           </td>
                         </tr>
                       ))
                    )}
                  </tbody>
                </table>
              </div>
              
              <div className="flex justify-between items-center shrink-0 pt-2 border-t">
                <span className="text-sm font-bold text-gray-500">
                   {reconciliationData.transactions.filter(t => t.matchedInvoiceId).length} Matches Ready
                </span>
                <div className="flex gap-3">
                  <button 
                    onClick={() => setReconciliationData(null)}
                    className="px-5 py-2.5 text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl font-bold transition"
                  >
                    Close
                  </button>
                  <button 
                    onClick={() => {
                       // Process all matched ones automatically
                       const matchedTransactions = reconciliationData.transactions.filter(t => t.matchedInvoiceId);
                       if (matchedTransactions.length === 0) return;
                       
                       let updatedInvoices = [...invoices];
                       matchedTransactions.forEach(tx => {
                          const idx = updatedInvoices.findIndex(i => i.id === tx.matchedInvoiceId);
                          if (idx !== -1) updatedInvoices[idx] = {...updatedInvoices[idx], status: InvoiceStatus.PAID};
                       });
                       
                       setInvoices(updatedInvoices);
                       StorageService.save(STORAGE_KEYS.INVOICES, updatedInvoices);
                       setReconciliationData(null);
                       alert(`Successfully marked ${matchedTransactions.length} invoices as Paid!`);
                    }}
                    disabled={reconciliationData.transactions.filter(t => t.matchedInvoiceId).length === 0}
                    className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
                  >
                    Process All Matched
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default App;
