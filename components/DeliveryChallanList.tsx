import { uploadFileToDrive } from '../services/GoogleDriveService';
import LZString from 'lz-string';
import React, { useState, useEffect, useMemo } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { DeliveryChallan, Client, DeliveryChallanStatus, UserBusinessProfile } from '../types';
import { DocumentTemplate } from './DocumentTemplate';
import { DocumentPreviewModal } from './DocumentPreviewModal';

// Declare html2pdf for TypeScript
declare var html2pdf: any;

interface DeliveryChallanListProps {
  onUpdateComment?: (id: string, comment: string) => void;
  challans: DeliveryChallan[];
  clients: Client[];
  userProfile: UserBusinessProfile;
  onEdit: (challan: DeliveryChallan) => void;
  onDuplicate: (challan: DeliveryChallan) => void;
  onUpdateStatus: (id: string, status: DeliveryChallanStatus) => void;
  onDelete: (id: string) => void;
  onConvertToInvoice: (challan: DeliveryChallan) => void;
}

const DeliveryChallanList: React.FC<DeliveryChallanListProps> = ({
  onUpdateComment, 
  challans, 
  clients, 
  userProfile,
  onEdit, 
  onDuplicate, 
  onUpdateStatus,
  onDelete,
  onConvertToInvoice 
}) => {
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [activeStatusMenuId, setActiveStatusMenuId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'date' | 'number'>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [shareData, setShareData] = useState<{ doc: DeliveryChallan, client: Client | undefined, target: 'whatsapp' | 'email' | 'download' | 'drive' } | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DeliveryChallan | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkShareData, setBulkShareData] = useState<{ docs: DeliveryChallan[], target: 'whatsapp' | 'email' | 'download' | 'drive' } | null>(null);

  useEffect(() => {
    setSelectedIds(prev => prev.filter(id => challans.some(c => c.id === id)));
  }, [challans]);

  const getClient = (id: string, doc?: DeliveryChallan) => {
    if (doc && doc.clientDetails) return doc.clientDetails;
    return clients.find(c => c.id === id);
  };

  const getStatusStyle = (status: DeliveryChallanStatus) => {
    switch (status) {
      case DeliveryChallanStatus.DELIVERED: return 'bg-emerald-100 text-emerald-700';
      case DeliveryChallanStatus.SENT: return 'bg-blue-100 text-blue-700';
      case DeliveryChallanStatus.RETURNED: return 'bg-red-100 text-red-700';
      case DeliveryChallanStatus.DRAFT: return 'bg-gray-100 text-gray-700';
      default: return 'bg-gray-100 text-gray-700';
    }
  };

  const handleRequestSignature = (challan: DeliveryChallan) => {
    const client = getClient(challan.clientId, challan);
    const data = {
      id: challan.id,
      number: challan.number,
      date: challan.date,
      clientName: client?.name || 'Receiver',
      showAmountDetails: Boolean(challan.showAmountDetails),
      items: challan.items.map(i => ({
        desc: i.description,
        hsn: i.hsn || '',
        qty: i.qty,
        amt: i.qty * i.rate
      })),
    };
    const encoded = LZString.compressToEncodedURIComponent(JSON.stringify(data));
    const url = `${window.location.origin}/?sign_challan=1&data=${encoded}`;

    const shareFallback = () => {
      navigator.clipboard?.writeText(url).catch(() => {});
      const waUrl = `https://wa.me/?text=${encodeURIComponent(`Please review and sign Delivery Challan ${challan.number}:\n\n${url}`)}`;
      window.open(waUrl, '_blank');
    };

    if (navigator.share) {
      navigator.share({
        title: 'Sign Delivery Challan',
        text: `Please review and sign Delivery Challan ${challan.number}:`,
        url: url
      }).catch((err) => {
        if (err?.name !== 'AbortError') {
          shareFallback();
        }
      });
    } else {
      shareFallback();
    }
    setActiveMenuId(null);
  };

  const sortedChallans = useMemo(() => {
    return [...challans].sort((a, b) => {
      const dateA = new Date(a.date).getTime();
      const dateB = new Date(b.date).getTime();
      if (sortBy === 'number') {
        const numA = a.number.toLowerCase();
        const numB = b.number.toLowerCase();
        return sortOrder === 'asc' ? numA.localeCompare(numB, undefined, { numeric: true }) : numB.localeCompare(numA, undefined, { numeric: true });
      }
      if (dateA === dateB) {
        const numA = a.number.toLowerCase();
        const numB = b.number.toLowerCase();
        return sortOrder === 'asc' ? numA.localeCompare(numB, undefined, { numeric: true }) : numB.localeCompare(numA, undefined, { numeric: true });
      }
      return sortOrder === 'desc' ? dateB - dateA : dateA - dateB;
    });
  }, [challans, sortBy, sortOrder]);

  const handleShare = (doc: DeliveryChallan, target: 'whatsapp' | 'email' | 'download' | 'drive') => {
    setShareData({ doc, client: getClient(doc.clientId, doc), target });
    setActiveMenuId(null);
  };

  const handleExportExcelReport = () => {
    const docs = challans.filter(c => selectedIds.includes(c.id));
    if (docs.length === 0) return;

    const data = docs.map((c, index) => ({
      'S.No': index + 1,
      'Challan No': c.number,
      'Date': c.date,
      'Comment': c.comment || '',
      'Client': getClient(c.clientId, c)?.name || 'Unknown',
      'Items': c.items.length,
      'Status': c.status,
    }));

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Delivery Challans Report");
    XLSX.writeFile(wb, `Delivery_Challans_Report_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  const handleExportPDFReport = () => {
    const docs = challans.filter(c => selectedIds.includes(c.id));
    if (docs.length === 0) return;

    const doc = new jsPDF();
    doc.setFontSize(18);
    doc.text('Delivery Challans Report', 14, 22);
    
    doc.setFontSize(11);
    doc.setTextColor(100);
    doc.text(`Generated on: ${new Date().toLocaleDateString()}`, 14, 30);
    doc.text(`Total Delivery Challans: ${docs.length}`, 14, 36);

    const tableColumn = ["S.No", "Challan No", "Date", "Comment", "Client", "Items", "Status"];
    const tableRows = docs.map((c, index) => [
      index + 1,
      c.number,
      c.date,
      c.comment || '',
      getClient(c.clientId, c)?.name || 'Unknown',
      `${c.items.length} Items`,
      c.status,
    ]);

    autoTable(doc, {
      head: [tableColumn],
      body: tableRows,
      startY: 44,
      theme: 'grid',
      headStyles: { fillColor: [79, 70, 229] },
      columnStyles: {
        0: { halign: 'center' },
        5: { halign: 'center' }
      }
    });

    doc.save(`Delivery_Challans_Report_${new Date().toISOString().split('T')[0]}.pdf`);
  };

  const handleBulkShare = (target: 'whatsapp' | 'email' | 'download' | 'drive') => {
    const docsToShare = challans.filter(c => selectedIds.includes(c.id));
    if (docsToShare.length === 0) return;
    setBulkShareData({ docs: docsToShare, target });
    setActiveMenuId(null);
  };

  const toggleSelectAll = () => {
    const allSelected = sortedChallans.length > 0 && sortedChallans.every(c => selectedIds.includes(c.id));
    if (allSelected) {
      const visibleIds = sortedChallans.map(c => c.id);
      setSelectedIds(prev => prev.filter(id => !visibleIds.includes(id)));
    } else {
      const visibleIds = sortedChallans.map(c => c.id);
      setSelectedIds(prev => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelect = (e: React.ChangeEvent<HTMLInputElement> | React.MouseEvent, id: string) => {
    e.stopPropagation();
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // Effect to capture and share PDF when shareData is set
  useEffect(() => {
    if (shareData && (window as any).html2pdf) {
        const generateAndShare = async () => {
            const element = document.getElementById('share-template');
            if (!element) return;
            
            // Allow a brief moment for React to render the template
            await new Promise(r => setTimeout(r, 500));

            const opt = {
                margin: 12.7,
                filename: `Challan-${shareData.doc.number}.pdf`,
                image: { type: 'jpeg', quality: 0.98 },
                html2canvas: { scale: 2, useCORS: true },
                jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
            };

            try {
                const pdfBlob = await (window as any).html2pdf().set(opt).from(element).outputPdf('blob');
                const file = new File([pdfBlob], `Challan-${shareData.doc.number}.pdf`, { type: 'application/pdf' });
                
                const clientName = shareData.client?.name || 'Customer';
                
                // Construct message from template
                const template = userProfile.emailTemplate || "Hi,\n\nPlease find the {type} \"{number}\"\n\nRegards,\n{companyName}";
                const messageText = template
                    .replace(/{type}/g, 'delivery challan')
                    .replace(/{number}/g, shareData.doc.number)
                    .replace(/{amount}/g, '') // No amount in challan usually
                    .replace(/{companyName}/g, userProfile.companyName);
                
                if (shareData.target === 'download') {
                    const url = URL.createObjectURL(pdfBlob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `Challan-${shareData.doc.number}.pdf`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                } else if (shareData.target === 'drive') {
                    try {
                        await uploadFileToDrive(file, 'CraftDaddy Delivery Challans');
                        alert(`Delivery Challan ${shareData.doc.number} saved to Google Drive successfully!`);
                    } catch (e: any) {
                        console.error('Drive upload error:', e);
                        alert(`Failed to save to Google Drive: ${e.message}`);
                    }
                } else if (shareData.target === 'whatsapp') {
                    // WhatsApp Logic
                    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
                        await navigator.share({
                            files: [file],
                            title: `Challan ${shareData.doc.number}`,
                            text: messageText
                        });
                    } else {
                        // Fallback for Desktop
                        const url = URL.createObjectURL(pdfBlob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `Challan-${shareData.doc.number}.pdf`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        
                        const waUrl = `https://wa.me/?text=${encodeURIComponent(messageText)}`;
                        window.open(waUrl, '_blank');
                        alert("PDF Downloaded. Please attach it to the WhatsApp message.");
                    }
                } else {
                    // Email Logic
                     if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
                        await navigator.share({
                            files: [file],
                            title: `Challan ${shareData.doc.number}`,
                            text: messageText
                        });
                    } else {
                         // Fallback for Desktop Email
                        const url = URL.createObjectURL(pdfBlob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `Challan-${shareData.doc.number}.pdf`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        
                        const subject = `Delivery Challan ${shareData.doc.number} from ${userProfile.companyName}`;
                        const mailtoUrl = `mailto:${shareData.client?.email || ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(messageText)}`;
                        window.open(mailtoUrl, '_blank');
                        alert("PDF Downloaded. Please attach the challan to the email.");
                    }
                }

            } catch (e) {
                console.error("PDF Share Error", e);
                alert("Could not generate PDF. Please use the Print option.");
            } finally {
                setShareData(null); // Reset
            }
        };
        generateAndShare();
    }
  }, [shareData, userProfile]);

  // Effect to capture and share bulk PDFs when bulkShareData is set
  useEffect(() => {
    if (bulkShareData && (window as any).html2pdf) {
      const generateBulkAndShare = async () => {
        try {
          await new Promise(r => setTimeout(r, 600));

          const files: File[] = [];

          for (let i = 0; i < bulkShareData.docs.length; i++) {
            const doc = bulkShareData.docs[i];
            const element = document.getElementById(`share-template-dc-bulk-${i}`);
            if (!element) continue;

            const opt = {
              margin: 12.7,
              filename: `Challan-${doc.number}.pdf`,
              image: { type: 'jpeg', quality: 0.98 },
              html2canvas: { scale: 2, useCORS: true },
              jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
            };

            const pdfBlob = await (window as any).html2pdf().set(opt).from(element).outputPdf('blob');

            if (bulkShareData.target === 'download') {
              const url = URL.createObjectURL(pdfBlob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `Challan-${doc.number}.pdf`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              await new Promise(r => setTimeout(r, 300));
            } else {
              files.push(new File([pdfBlob], `Challan-${doc.number}.pdf`, { type: 'application/pdf' }));
            }
          }

          if (bulkShareData.target === 'drive') {
            try {
              const JSZip = (await import('jszip')).default;
              const zip = new JSZip();
              files.forEach(f => zip.file(f.name, f));
              const content = await zip.generateAsync({ type: 'blob' });
              const zipFile = new File([content], 'Bulk_Delivery_Challans.zip', { type: 'application/zip' });
              await uploadFileToDrive(zipFile, 'CraftDaddy Delivery Challans');
              alert('Bulk delivery challans saved to Google Drive successfully!');
            } catch (e: any) {
              console.error('Drive upload error:', e);
              alert(`Failed to save bulk delivery challans to Google Drive: ${e.message}`);
            }
          } else if (bulkShareData.target !== 'download' && files.length > 0) {
            if (navigator.share && navigator.canShare && navigator.canShare({ files })) {
              await navigator.share({
                files,
                title: `Multiple Delivery Challans`,
                text: `Please find the attached delivery challans from ${userProfile.companyName}.`
              });
            } else {
              for (const f of files) {
                const url = URL.createObjectURL(f);
                const a = document.createElement('a');
                a.href = url;
                a.download = f.name;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                await new Promise(r => setTimeout(r, 300));
              }

              if (bulkShareData.target === 'email') {
                const mailtoUrl = `mailto:?subject=${encodeURIComponent(`Delivery Challans from ${userProfile.companyName}`)}&body=${encodeURIComponent(`Please find the attached delivery challans.`)}`;
                window.open(mailtoUrl, '_blank');
                alert("Multiple PDFs Downloaded. Please attach them to your email.");
              } else if (bulkShareData.target === 'whatsapp') {
                const waUrl = `https://wa.me/?text=${encodeURIComponent(`Please find the attached delivery challans from ${userProfile.companyName}.`)}`;
                window.open(waUrl, '_blank');
                alert("Multiple PDFs Downloaded. Please attach them to your WhatsApp message.");
              }
            }
          }
        } catch (e) {
          console.error("Bulk PDF Share Error", e);
          alert("Could not generate some PDFs. Please try again or use the print option.");
        } finally {
          setBulkShareData(null);
          setSelectedIds([]);
        }
      };

      generateBulkAndShare();
    }
  }, [bulkShareData, userProfile]);

  // Close menu when clicking outside
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      if (activeMenuId && !(e.target as Element).closest('.action-menu-container') && !(e.target as Element).closest('.action-menu-trigger')) {
        setActiveMenuId(null);
      }
      if (activeStatusMenuId && !(e.target as Element).closest('.status-menu-container') && !(e.target as Element).closest('.status-menu-trigger')) {
        setActiveStatusMenuId(null);
      }
    };

    window.addEventListener('click', handleGlobalClick);
    
    return () => {
        window.removeEventListener('click', handleGlobalClick);
    };
  }, [activeMenuId, activeStatusMenuId]);

  const toggleMenu = (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      if (activeMenuId === id) {
          setActiveMenuId(null);
          return;
      }
      setActiveMenuId(id);
  };

  const activeChallan = challans.find(c => c.id === activeMenuId);

  return (
    <div className="space-y-4">
      <div className="flex justify-end px-1">
        <div className="flex items-center gap-2 bg-white px-3 py-1.5 rounded-lg border border-gray-100 shadow-sm">
          <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Sort:</label>
          <select 
            value={sortOrder} 
            onChange={(e) => setSortOrder(e.target.value as 'asc' | 'desc')}
            className="text-xs font-bold text-gray-600 outline-none cursor-pointer"
          >
            <option value="desc">Latest First</option>
            <option value="asc">Oldest First</option>
          </select>
        </div>
      </div>
      {selectedIds.length > 0 && (
        <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-3 flex flex-wrap gap-3 justify-between items-center animate-in fade-in slide-in-from-top-2">
            <span className="text-indigo-800 font-bold text-sm px-3">{selectedIds.length} challan(s) selected</span>
            <div className="flex flex-wrap gap-2">
                <button onClick={handleExportExcelReport} className="px-3 py-1.5 bg-green-600 text-white text-xs font-bold rounded-lg shadow-sm hover:bg-green-700 flex items-center gap-2 transition">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    Report (Excel)
                </button>
                <button onClick={handleExportPDFReport} className="px-3 py-1.5 bg-red-600 text-white text-xs font-bold rounded-lg shadow-sm hover:bg-red-700 flex items-center gap-2 transition">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    Report (PDF)
                </button>
                <button onClick={() => handleBulkShare('drive')} className="px-3 py-1.5 bg-white text-indigo-700 text-xs font-bold rounded-lg shadow-sm border border-indigo-200 hover:bg-indigo-50 flex items-center gap-2 transition">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" /></svg>
                    Save to Drive
                </button>
                <button onClick={() => handleBulkShare('download')} className="px-3 py-1.5 bg-white text-gray-700 text-xs font-bold rounded-lg shadow-sm border border-gray-200 hover:bg-gray-50 flex items-center gap-2 transition">
                    <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                    Download All
                </button>
                <button onClick={() => handleBulkShare('email')} className="px-3 py-1.5 bg-blue-600 text-white text-xs font-bold rounded-lg shadow-sm hover:bg-blue-700 flex items-center gap-2 transition">
                    <svg className="w-4 h-4 opacity-80" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                    Email All
                </button>
                <button onClick={() => handleBulkShare('whatsapp')} className="px-3 py-1.5 bg-emerald-500 text-white text-xs font-bold rounded-lg shadow-sm hover:bg-emerald-600 flex items-center gap-2 transition">
                    <svg className="w-4 h-4 opacity-80" fill="currentColor" viewBox="0 0 24 24"><path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.038 3.284l-.569 2.1c-.08.293.18.559.479.498l2.126-.432c.945.483 2.016.75 3.125.75 3.181 0 5.767-2.586 5.768-5.766 0-3.18-2.587-5.766-5.768-5.766zM15.42 14.512c-.157.443-.79.802-1.22.888-.344.068-.788.125-1.272-.034-1.127-.372-2.316-1.577-3.23-2.616-.27-.306-.5-.59-.684-.848-.382-.544-.65-1.157-.315-1.583.104-.131.296-.285.442-.387.112-.078.225-.131.309-.131.085 0 .17.001.24.004.073.003.15.006.216.143.085.18.29.702.315.754.025.05.04.109.008.173-.031.065-.07.106-.144.186l-.216.242c-.068.077-.14.16-.06.297.08.137.354.584.761.947.525.467.967.61 1.104.678.137.069.217.057.297-.034.08-.09.344-.403.435-.54.092-.137.183-.114.306-.068.123.046.779.367.914.435.134.068.223.102.257.16.034.058.034.336-.123.779zM12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8-8 8z" /></svg>
                    WhatsApp All
                </button>
            </div>
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden relative">
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left min-w-[800px]">
            <thead className="bg-gray-50 border-b border-gray-100">
              <tr>
                <th className="px-6 py-4 w-12 text-center">
                    <input 
                       type="checkbox" 
                       checked={sortedChallans.length > 0 && sortedChallans.every(c => selectedIds.includes(c.id))} 
                       onChange={toggleSelectAll}
                       className="w-4 h-4 text-indigo-600 rounded border-gray-300 focus:ring-indigo-500 cursor-pointer"
                    />
                </th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Identity</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Comment</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Customer</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Date</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Items</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Status</th>
                <th className="px-6 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sortedChallans.map((challan) => {
                return (
                  <tr key={challan.id} className={`hover:bg-gray-50 transition cursor-pointer ${selectedIds.includes(challan.id) ? 'bg-indigo-50/30' : ''}`} onClick={(e) => toggleSelect(e, challan.id)}>
                    <td className="px-6 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                      <input 
                         type="checkbox" 
                         checked={selectedIds.includes(challan.id)} 
                         onChange={(e) => toggleSelect(e, challan.id)}
                         className="w-4 h-4 text-indigo-600 rounded border-gray-300 focus:ring-indigo-500 cursor-pointer"
                      />
                    </td>
                    <td className="px-6 py-4 font-bold text-gray-900">{challan.number}</td>
                    <td className="px-6 py-4 text-gray-600 text-xs font-bold max-w-[150px] align-top" onClick={(e) => e.stopPropagation()}>
                    <textarea 
                      defaultValue={challan.comment || ''}
                      placeholder="Add comment..."
                      className="w-full bg-transparent border-b border-transparent hover:border-gray-300 focus:border-indigo-500 focus:outline-none transition-colors px-1 py-0.5 placeholder-gray-300 text-gray-600 font-bold text-xs resize-none overflow-hidden break-words"
                      rows={1}
                      ref={(el) => {
                        if (el) {
                          el.style.height = 'auto';
                          el.style.height = el.scrollHeight + 'px';
                        }
                      }}
                      onInput={(e) => {
                        e.currentTarget.style.height = 'auto';
                        e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px';
                      }}
                      onBlur={(e) => {
                        if (onUpdateComment && e.target.value !== (challan.comment || '')) {
                          onUpdateComment(challan.id, e.target.value);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  </td>
                    <td className="px-6 py-4 text-gray-600 truncate max-w-[150px] font-medium">{getClient(challan.clientId, challan)?.name || 'Unknown Client'}</td>
                    <td className="px-6 py-4 text-gray-500 text-xs font-bold uppercase">
                      <div className="flex items-center gap-2">
                        {new Date(challan.date).toLocaleDateString('en-IN', {day: 'numeric', month: 'short'})}
                        {challan.signatureUrl && (
                          <span className="bg-emerald-100 text-emerald-700 p-1 rounded-full" title="Signed">
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-medium text-gray-700">{challan.items.length} Items</td>
                    <td className="px-6 py-4" onClick={(e) => e.stopPropagation()}>
                      <div className="relative">
                        <button 
                          onClick={(e) => {
                              e.stopPropagation();
                              setActiveStatusMenuId(activeStatusMenuId === challan.id ? null : challan.id);
                              setActiveMenuId(null);
                          }}
                          className={`status-menu-trigger px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-wider ${getStatusStyle(challan.status)} cursor-pointer whitespace-nowrap`}
                        >
                          {challan.status}
                        </button>
                        {activeStatusMenuId === challan.id && (
                          <div className="status-menu-container absolute left-0 top-full mt-1 bg-white border border-gray-100 shadow-2xl rounded-xl z-50 py-1 min-w-[120px] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-100">
                              <button onClick={() => { onUpdateStatus(challan.id, DeliveryChallanStatus.DELIVERED); setActiveStatusMenuId(null); }} className="text-left px-4 py-2 text-xs hover:bg-emerald-50 text-emerald-600 font-bold">Mark Delivered</button>
                              <button onClick={() => { onUpdateStatus(challan.id, DeliveryChallanStatus.SENT); setActiveStatusMenuId(null); }} className="text-left px-4 py-2 text-xs hover:bg-blue-50 text-blue-600 font-bold">Mark Sent</button>
                              <button onClick={() => { onUpdateStatus(challan.id, DeliveryChallanStatus.RETURNED); setActiveStatusMenuId(null); }} className="text-left px-4 py-2 text-xs hover:bg-red-50 text-red-600 font-bold">Mark Returned</button>
                              <button onClick={() => { onUpdateStatus(challan.id, DeliveryChallanStatus.DRAFT); setActiveStatusMenuId(null); }} className="text-left px-4 py-2 text-xs hover:bg-gray-50 text-gray-600 font-bold">Mark Draft</button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="flex justify-end gap-1 relative">
                        <button 
                          onClick={() => setPreviewDoc(challan)}
                          className="p-2.5 text-indigo-600 hover:bg-indigo-50 rounded-xl transition"
                          title="Preview"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                        </button>
                        <button 
                          onClick={() => onEdit(challan)}
                          className="p-2.5 text-gray-500 hover:bg-gray-100 hover:text-gray-900 rounded-xl transition"
                          title="Edit"
                        >
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                        </button>
                        
                        <button 
                            className={`p-2.5 rounded-xl transition action-menu-trigger ${activeMenuId === challan.id ? 'bg-gray-100 text-gray-900' : 'text-gray-400 hover:bg-gray-100'}`}
                            onClick={(e) => toggleMenu(e, challan.id)}
                            data-menu-id={challan.id}
                        >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 12h.01M12 12h.01M19 12h.01M6 12a1 1 0 11-2 0 1 1 0 012 0zm7 0a1 1 0 11-2 0 1 1 0 012 0zm7 0a1 1 0 11-2 0 1 1 0 012 0z" /></svg>
                        </button>

                      {/* Inline floating menu */}
                      {activeMenuId === challan.id && (
                          <div 
                              className="action-menu-container absolute right-0 top-[calc(100%+4px)] bg-white border border-gray-100 shadow-2xl rounded-2xl z-50 py-2 w-56 flex flex-col text-left overflow-hidden animate-in fade-in zoom-in-95 duration-100"
                          >
                              <button 
                                onClick={() => { setPreviewDoc(challan); setActiveMenuId(null); }} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                  Preview
                              </button>
                              <button 
                                onClick={() => { onDuplicate(challan); setActiveMenuId(null); }} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" /></svg>
                                  Duplicate
                              </button>
                              <button 
                                onClick={() => handleRequestSignature(challan)} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-emerald-50 hover:text-emerald-600 font-bold transition border-b border-gray-50"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                                  Request Signature
                              </button>
                              <button 
                                onClick={() => { onEdit(challan); setActiveMenuId(null); }} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                                  Edit
                              </button>
                              <button 
                                onClick={() => { onConvertToInvoice(challan); setActiveMenuId(null); }} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" /></svg>
                                  Convert to Invoice
                              </button>
                              <button 
                                onClick={() => handleShare(challan, 'download')} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-gray-700 hover:bg-indigo-50 hover:text-indigo-600 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                                  Download PDF
                              </button>
                              <div className="h-px bg-gray-100 my-1 mx-2"></div>
                              <button 
                                onClick={() => handleShare(challan, 'whatsapp')} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-emerald-600 hover:bg-emerald-50 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.038 3.284l-.569 2.1c-.08.293.18.559.479.498l2.126-.432c.945.483 2.016.75 3.125.75 3.181 0 5.767-2.586 5.768-5.766 0-3.18-2.587-5.766-5.768-5.766zM15.42 14.512c-.157.443-.79.802-1.22.888-.344.068-.788.125-1.272-.034-1.127-.372-2.316-1.577-3.23-2.616-.27-.306-.5-.59-.684-.848-.382-.544-.65-1.157-.315-1.583.104-.131.296-.285.442-.387.112-.078.225-.131.309-.131.085 0 .17.001.24.004.073.003.15.006.216.143.085.18.29.702.315.754.025.05.04.109.008.173-.031.065-.07.106-.144.186l-.216.242c-.068.077-.14.16-.06.297.08.137.354.584.761.947.525.467.967.61 1.104.678.137.069.217.057.297-.034.08-.09.344-.403.435-.54.092-.137.183-.114.306-.068.123.046.779.367.914.435.134.068.223.102.257.16.034.058.034.336-.123.779zM12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8-8 8z" /></svg>
                                  Share WhatsApp
                              </button>
                              <button 
                                onClick={() => handleShare(challan, 'email')} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-blue-600 hover:bg-blue-50 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                                  Share Email
                              </button>
                              <div className="h-px bg-gray-100 my-1 mx-2"></div>
                              <button 
                                onClick={() => { onDelete(challan.id); setActiveMenuId(null); }} 
                                className="flex items-center gap-3 px-4 py-3 text-sm text-red-500 hover:bg-red-50 font-bold transition"
                              >
                                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                  Delete
                              </button>
                          </div>
                      )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            {challans.length === 0 && (
              <tr>
                <td colSpan={8} className="px-6 py-10 text-center text-gray-400">No delivery challans in directory.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>

      {/* Hidden container for PDF generation */}
      {(shareData || bulkShareData) && (
          <div className="fixed left-[-9999px] top-0">
             {shareData && (
                <div id="share-template">
                    <DocumentTemplate document={shareData.doc} userProfile={userProfile} client={shareData.client} mode="delivery-challan" />
                </div>
             )}
             {bulkShareData && bulkShareData.docs.map((doc, i) => (
                <div id={`share-template-dc-bulk-${i}`} key={`bulk-dc-${doc.id}`}>
                    <DocumentTemplate document={doc} userProfile={userProfile} client={getClient(doc.clientId, doc)} mode="delivery-challan" />
                </div>
             ))}
          </div>
      )}

      {/* Document Preview Modal */}
      {previewDoc && (
          <DocumentPreviewModal
              isOpen={!!previewDoc}
              onClose={() => setPreviewDoc(null)}
              document={previewDoc}
              client={getClient(previewDoc.clientId, previewDoc) || {} as Client}
              userProfile={userProfile}
              mode="delivery-challan"
          />
      )}
    </div>
  );
};

export default DeliveryChallanList;
