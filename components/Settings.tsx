
import React, { useState, useRef, useEffect } from 'react';
import { UserBusinessProfile, Address } from '../types';
import { INDIAN_STATES } from '../constants';
import { StorageService, setSupabaseConfig } from '../services/StorageService';
import { SUPABASE_SETUP_SQL } from '../constants/supabaseSql';
import * as XLSX from 'xlsx';
import { initAuth, googleSignIn, logout, getAccessToken, uploadBackupToDrive, sendBackupEmail } from '../services/GoogleDriveService';
import { generateMasterBackupBlob } from '../services/BackupService';

interface SettingsProps {
  profile: UserBusinessProfile;
  onSave: (profile: UserBusinessProfile) => void;
}

const Settings: React.FC<SettingsProps> = ({ profile, onSave }) => {
  const [formData, setFormData] = useState<UserBusinessProfile>(profile);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const signatureInputRef = useRef<HTMLInputElement>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  const [supabaseUrl, setSupabaseUrl] = useState((window as any).SUPABASE_URL || '');
  const [supabaseKey, setSupabaseKey] = useState((window as any).SUPABASE_ANON_KEY || '');
  const [showSqlModal, setShowSqlModal] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [testStatus, setTestStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [testResultMsg, setTestResultMsg] = useState('');
  const [syncInfo, setSyncInfo] = useState(StorageService.getSyncInfo());

  useEffect(() => {
    const handleSyncChange = () => setSyncInfo(StorageService.getSyncInfo());
    window.addEventListener('sync-status-change', handleSyncChange);
    return () => window.removeEventListener('sync-status-change', handleSyncChange);
  }, []);

  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [backupData, setBackupData] = useState<Record<string, string> | null>(null);
  const [selectedRestoreKeys, setSelectedRestoreKeys] = useState<string[]>([]);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'overwrite'>('merge');

  const [webhookSyncStatus, setWebhookSyncStatus] = useState<string>(localStorage.getItem('bos_cloud_webhook_sync_status') || 'idle');
  const [webhookLastSync, setWebhookLastSync] = useState<string>(localStorage.getItem('bos_cloud_webhook_last_sync') || '');

  const [needsAuth, setNeedsAuth] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [isDriveBackingUp, setIsDriveBackingUp] = useState(false);
  const [isEmailingBackup, setIsEmailingBackup] = useState(false);
  const [driveUser, setDriveUser] = useState<any>(null);

  useEffect(() => {
    const unsubscribe = initAuth(
      (user, token) => {
        setNeedsAuth(false);
        setDriveUser(user);
      },
      () => {
        setNeedsAuth(true);
        setDriveUser(null);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    try {
      const result = await googleSignIn();
      if (result) {
        setNeedsAuth(false);
        setDriveUser(result.user);
      }
    } catch (err: any) {
      console.error('Login failed:', err);
      if (err?.code === 'auth/unauthorized-domain') {
        alert("Error: This domain (" + window.location.hostname + ") is not authorized for Google Sign-In. \n\nPlease go to Firebase Console -> Authentication -> Settings -> Authorized domains, and add this domain to the list.");
      } else if (err?.code !== 'auth/popup-closed-by-user') {
        alert("Google Sign-In failed: " + (err?.message || "Unknown error"));
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleDriveBackup = async () => {
    try {
      setIsDriveBackingUp(true);
      
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
      const filename = `CraftDaddy_Master_Backup_${timestamp}.xlsx`;
      
      const blob = generateMasterBackupBlob();

      await uploadBackupToDrive(blob, filename);
      localStorage.setItem('bos_cloud_last_drive_backup_date', new Date().toISOString().split('T')[0]);
      alert('Backup successfully uploaded to Google Drive!');
    } catch (err) {
      console.error('Drive backup failed:', err);
      alert('Failed to backup to Google Drive. Please try logging in again.');
      setNeedsAuth(true);
    } finally {
      setIsDriveBackingUp(false);
    }
  };

  const handleEmailBackup = async () => {
    try {
      setIsEmailingBackup(true);
      
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
      const filename = `CraftDaddy_Master_Backup_${timestamp}.xlsx`;
      
      const blob = generateMasterBackupBlob();

      await sendBackupEmail(blob, filename, driveUser?.email || '');
      alert('Backup successfully emailed!');
    } catch (err) {
      console.error('Email backup failed:', err);
      alert('Failed to email backup. Please try logging in again and verify your email settings.');
      setNeedsAuth(true);
    } finally {
      setIsEmailingBackup(false);
    }
  };

  useEffect(() => {
    const handleWebhookUpdate = () => {
      setWebhookSyncStatus(localStorage.getItem('bos_cloud_webhook_sync_status') || 'idle');
      setWebhookLastSync(localStorage.getItem('bos_cloud_webhook_last_sync') || '');
    };
    window.addEventListener('webhook-sync-update', handleWebhookUpdate);
    return () => window.removeEventListener('webhook-sync-update', handleWebhookUpdate);
  }, []);

  const handleSignatureUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, signatureUrl: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, logoUrl: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const updateAddress = (field: keyof Address, value: string) => {
    setFormData(prev => ({
      ...prev,
      address: { ...prev.address, [field]: value }
    }));
  };

  const handleTestConnection = async () => {
    if (!supabaseUrl.trim() || !supabaseKey.trim()) {
      setTestStatus('error');
      setTestResultMsg('Please enter both Supabase Project URL and Anon API Key.');
      return;
    }
    setTestStatus('testing');
    setTestResultMsg('');
    const res = await StorageService.testConnection(supabaseUrl, supabaseKey);
    if (res.success) {
      setTestStatus('success');
      setTestResultMsg(res.message);
    } else {
      setTestStatus('error');
      setTestResultMsg(res.message);
    }
  };

  const handleDisconnect = () => {
    StorageService.disconnectCloud();
    setSupabaseUrl('');
    setSupabaseKey('');
    setTestStatus('idle');
    setTestResultMsg('');
    setErrorMessage('');
    setSyncInfo(StorageService.getSyncInfo());
  };

  const handleRetrySyncNow = async () => {
    setTestStatus('testing');
    setTestResultMsg('Testing connection & syncing data to Supabase...');
    const ok = await StorageService.retrySync();
    if (ok) {
      setTestStatus('success');
      setTestResultMsg('All local data successfully synced to Supabase!');
    } else {
      setTestStatus('error');
      setTestResultMsg(StorageService.getSyncInfo().lastError || 'Sync failed. Run the SQL Script in your Supabase SQL Editor.');
    }
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveStatus('saving');
    setErrorMessage('');
    
    if (supabaseUrl.trim() && supabaseKey.trim()) {
      setSupabaseConfig(supabaseUrl, supabaseKey);
      const testResult = await StorageService.testConnection(supabaseUrl, supabaseKey);
      if (!testResult.success) {
        setSaveStatus('error');
        setErrorMessage(testResult.message);
        return;
      }
    } else if (!supabaseUrl.trim() && !supabaseKey.trim()) {
      setSupabaseConfig(null, null);
    }

    onSave(formData);
    setTimeout(() => {
      setSaveStatus('saved');
      setTimeout(() => setSaveStatus('idle'), 2000);
      window.location.reload(); 
    }, 500);
  };

  const SectionSaveButton = () => (
    <div className="mt-6 flex justify-end border-t border-gray-100 pt-4">
      <button type="submit" disabled={saveStatus === 'saving'} className={`px-6 py-2.5 rounded-xl font-bold transition shadow-sm flex items-center gap-2 ${saveStatus === 'saved' ? 'bg-emerald-500 text-white' : saveStatus === 'error' ? 'bg-red-600 text-white' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
        {saveStatus === 'saving' ? 'Saving...' : saveStatus === 'saved' ? 'Saved' : 'Save Changes'}
      </button>
    </div>
  );

  return (
    <div className="p-4 md:p-8 max-w-4xl mx-auto animate-in fade-in duration-500">
      <div className="mb-8">
        <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight">Business Settings</h1>
        <p className="text-gray-500 text-sm">Configure your company identity, communication, and cloud storage.</p>
      </div>

      <form onSubmit={handleSave} className="space-y-6">
        {/* Cloud Connection */}
        <div className="bg-gradient-to-br from-indigo-950 via-indigo-900 to-purple-950 p-6 rounded-2xl shadow-xl border border-indigo-700/80 text-white">
          <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
            <div>
              <h2 className="text-lg font-bold flex items-center gap-2">
                <svg className="w-6 h-6 text-indigo-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 15a4 4 0 004 4h9a5 5 0 10-.1-9.999 5.002 5.002 0 10-9.78 2.096A4.001 4.001 0 003 15z" /></svg>
                Cloud Connectivity (Supabase)
              </h2>
              <p className="text-indigo-200 text-xs mt-1">
                Real-time multi-device cloud synchronization via Supabase PostgreSQL.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 ${
                !syncInfo.enabled
                  ? 'bg-white/10 text-white/50 border border-white/10'
                  : syncInfo.status === 'error'
                  ? 'bg-red-500/80 text-white border border-red-400'
                  : syncInfo.status === 'syncing'
                  ? 'bg-amber-500/80 text-white'
                  : 'bg-emerald-500 text-white'
              }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${
                  !syncInfo.enabled
                    ? 'bg-gray-400'
                    : syncInfo.status === 'error'
                    ? 'bg-white animate-ping'
                    : syncInfo.status === 'syncing'
                    ? 'bg-white animate-pulse'
                    : 'bg-white'
                }`}></span>
                {!syncInfo.enabled
                  ? 'Local Mode (Offline)'
                  : syncInfo.status === 'error'
                  ? 'Sync Error'
                  : syncInfo.status === 'syncing'
                  ? 'Syncing...'
                  : 'Cloud Live'}
              </span>
            </div>
          </div>

          {/* Sync Error Notice if active */}
          {(syncInfo.status === 'error' || syncInfo.lastError || errorMessage) && (
            <div className="mb-5 p-4 bg-red-950/80 border border-red-500/60 rounded-xl text-xs space-y-2.5">
              <div className="flex items-start gap-2.5 text-red-200">
                <svg className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <div className="flex-1">
                  <div className="font-bold text-sm text-red-100">Sync Error Detected</div>
                  <div className="mt-1 text-red-200/90 font-mono text-[11px] break-words bg-red-900/50 p-2 rounded border border-red-700/50">
                    {syncInfo.lastError || errorMessage || 'Failed to sync with Supabase'}
                  </div>
                  <p className="mt-2 text-indigo-100">
                    <strong>Why this happens:</strong> Most often, the <code className="bg-black/30 px-1 rounded text-amber-200">user_data</code> table has not been created in Supabase yet, or needs the updated Row-Level Security policy.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1 border-t border-red-800/60">
                <button
                  type="button"
                  onClick={() => setShowSqlModal(prev => !prev)}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  {showSqlModal ? 'Hide SQL Script' : 'View & Copy SQL Fix Script'}
                </button>
                <button
                  type="button"
                  onClick={handleRetrySyncNow}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                  Retry Sync Now
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-white/80 hover:text-white rounded-lg text-xs font-semibold transition ml-auto"
                >
                  Switch to Offline Local Mode
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1.5">
                Supabase Project URL
              </label>
              <input 
                type="text" 
                className="w-full p-3 border rounded-xl bg-indigo-950/60 text-white outline-none focus:ring-2 focus:ring-indigo-400 border-indigo-700 font-mono text-xs"
                value={supabaseUrl}
                onChange={e => {
                  setSupabaseUrl(e.target.value);
                  setTestStatus('idle');
                  setTestResultMsg('');
                }}
                placeholder="https://xyz.supabase.co"
              />
            </div>
            <div>
              <label className="block text-[10px] font-black text-indigo-300 uppercase tracking-widest mb-1.5">
                Anon API Key (Public)
              </label>
              <input 
                type="password" 
                className="w-full p-3 border rounded-xl bg-indigo-950/60 text-white outline-none focus:ring-2 focus:ring-indigo-400 border-indigo-700 font-mono text-xs"
                value={supabaseKey}
                onChange={e => {
                  setSupabaseKey(e.target.value);
                  setTestStatus('idle');
                  setTestResultMsg('');
                }}
                placeholder="eyJhbGciOiJIUzI1NiI..."
              />
            </div>
          </div>

          {/* Quick Actions & SQL button */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-indigo-800/80">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testStatus === 'testing'}
                className="px-4 py-2 bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-bold rounded-xl transition shadow flex items-center gap-2"
              >
                {testStatus === 'testing' ? (
                  <>
                    <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg>
                    Testing Connection...
                  </>
                ) : (
                  <>
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                    Test Connection
                  </>
                )}
              </button>
              
              <button
                type="button"
                onClick={() => setShowSqlModal(prev => !prev)}
                className="px-3 py-2 bg-white/10 hover:bg-white/20 text-indigo-200 hover:text-white text-xs font-bold rounded-xl transition border border-white/10 flex items-center gap-1.5"
              >
                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 20l4-16m4 4l4 4-4 4M6 16l-4-4 4-4" /></svg>
                {showSqlModal ? 'Close SQL Guide' : 'SQL Setup Guide'}
              </button>

              {StorageService.isCloudEnabled() && (
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="px-3 py-2 text-white/50 hover:text-red-300 text-xs font-bold transition flex items-center gap-1"
                >
                  Disconnect
                </button>
              )}
            </div>

            {syncInfo.lastSync && (
              <span className="text-[11px] text-indigo-300/80">
                Last sync: {new Date(syncInfo.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            )}
          </div>

          {/* Test Status feedback */}
          {testStatus !== 'idle' && testResultMsg && (
            <div className={`mt-3 p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
              testStatus === 'success' 
                ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-200' 
                : 'bg-red-950/80 border-red-500/60 text-red-200'
            }`}>
              {testStatus === 'success' ? (
                <svg className="w-5 h-5 text-emerald-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
              ) : (
                <svg className="w-5 h-5 text-red-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              )}
              <div className="flex-1">
                <span className="font-bold">{testStatus === 'success' ? 'Success: ' : 'Error: '}</span>
                <span>{testResultMsg}</span>
              </div>
            </div>
          )}

          {/* Expandable SQL Setup Instructions */}
          {showSqlModal && (
            <div className="mt-5 p-4 bg-indigo-950/90 rounded-xl border border-indigo-700/80 space-y-3">
              <div className="flex items-center justify-between">
                <div className="font-bold text-sm text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-indigo-400"></span>
                  Supabase SQL Database Setup Script
                </div>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                    copiedSql ? 'bg-emerald-500 text-white' : 'bg-indigo-600 hover:bg-indigo-500 text-white'
                  }`}
                >
                  {copiedSql ? (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                      Copied!
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>
                      Copy SQL Script
                    </>
                  )}
                </button>
              </div>

              <div className="text-xs text-indigo-200 space-y-1">
                <p><strong>3-Step Quick Setup:</strong></p>
                <ol className="list-decimal list-inside space-y-1 pl-1 text-[11px] text-indigo-200/90">
                  <li>Open your <strong>Supabase Dashboard</strong> and click <strong>SQL Editor</strong> in the left sidebar.</li>
                  <li>Click <strong>New Query</strong>, paste the script below, and click <strong>Run</strong>.</li>
                  <li>Copy your <strong>Project URL</strong> and <strong>anon public API key</strong> into the boxes above and click <strong>Apply & Sync Cloud</strong>.</li>
                </ol>
              </div>

              <div className="relative">
                <pre className="p-3 bg-black/60 rounded-lg text-[10px] font-mono text-indigo-200 overflow-x-auto max-h-56 border border-white/10 select-all">
                  {SUPABASE_SETUP_SQL}
                </pre>
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-4">
          <button type="submit" disabled={saveStatus === 'saving'} className={`px-10 py-4 rounded-xl font-bold transition shadow-lg flex items-center gap-2 ${saveStatus === 'saved' ? 'bg-emerald-500 text-white' : saveStatus === 'error' ? 'bg-red-600 text-white' : 'bg-indigo-600 text-white hover:bg-indigo-700'}`}>
            {saveStatus === 'saving' ? 'Syncing...' : saveStatus === 'saved' ? 'Synced Successfully' : saveStatus === 'error' ? 'Try Again' : 'Apply & Sync Cloud'}
          </button>
        </div>

        {/* Company Branding */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-4 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-indigo-600 rounded-full"></span>
            Company Branding
          </h2>
          <div className="flex flex-col md:flex-row gap-6 mb-6">
            <div className="flex flex-col sm:flex-row items-center gap-6">
            <div className="w-32 h-32 border-2 border-dashed border-gray-200 rounded-2xl flex items-center justify-center p-2 bg-gray-50 overflow-hidden relative group">
              {formData.logoUrl ? (
                <img src={formData.logoUrl} className="max-h-full max-w-full object-contain" alt="Logo Preview" />
              ) : (
                <div className="text-center">
                  <svg className="w-8 h-8 text-gray-300 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                  <p className="text-[10px] text-gray-400 font-bold mt-1 uppercase">No Logo</p>
                </div>
              )}
              <div onClick={() => fileInputRef.current?.click()} className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition-opacity">
                <span className="text-white text-xs font-bold uppercase tracking-widest">Change</span>
              </div>
            </div>
            <div className="flex-1 text-center sm:text-left">
              <input type="file" ref={fileInputRef} onChange={handleLogoUpload} className="hidden" accept="image/*" />
              <p className="text-sm font-bold text-gray-700">Company Logo</p>
              <p className="text-xs text-gray-500 mt-1 mb-4">Visible on all documents.</p>
              <button type="button" onClick={() => fileInputRef.current?.click()} className="px-4 py-2 border border-indigo-200 text-indigo-600 rounded-xl text-xs font-bold hover:bg-indigo-50 transition">Select Image</button>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-6 border-t border-gray-100 md:border-t-0 md:border-l md:pl-6 pt-6 md:pt-0">
            <div className="w-32 h-32 border-2 border-dashed border-gray-200 rounded-2xl flex items-center justify-center p-2 bg-gray-50 overflow-hidden relative group">
              {formData.signatureUrl ? (
                <img src={formData.signatureUrl} className="max-h-full max-w-full object-contain" alt="Signature Preview" />
              ) : (
                <div className="text-center">
                  <svg className="w-8 h-8 text-gray-300 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                  <p className="text-[10px] text-gray-400 font-bold mt-1 uppercase">No Sign</p>
                </div>
              )}
              <div onClick={() => signatureInputRef.current?.click()} className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center cursor-pointer transition-opacity">
                <span className="text-white text-xs font-bold uppercase tracking-widest">Change</span>
              </div>
            </div>
            <div className="flex-1 text-center sm:text-left">
              <input type="file" ref={signatureInputRef} onChange={handleSignatureUpload} className="hidden" accept="image/*" />
              <p className="text-sm font-bold text-gray-700">Digital Signature</p>
              <p className="text-xs text-gray-500 mt-1 mb-4">Visible on all documents.</p>
              <button type="button" onClick={() => signatureInputRef.current?.click()} className="px-4 py-2 border border-indigo-200 text-indigo-600 rounded-xl text-xs font-bold hover:bg-indigo-50 transition">Select Signature</button>
            </div>
          </div>
          </div>
          <SectionSaveButton />
        </div>

        {/* Business Details */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-emerald-500 rounded-full"></span>
            General Information
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-3">
              <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Legal Business Name</label>
              <input required type="text" className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 font-bold" value={formData.companyName} onChange={e => setFormData({ ...formData, companyName: e.target.value })} />
            </div>
            <div className="md:col-span-3">
              <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Registered Address</label>
              <input required type="text" className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100" value={formData.address.street} onChange={e => updateAddress('street', e.target.value)} />
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">City</label>
              <input required type="text" className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100" value={formData.address.city} onChange={e => updateAddress('city', e.target.value)} />
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">State</label>
              <select className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100" value={formData.address.stateCode} onChange={e => {
                  const state = INDIAN_STATES.find(s => s.code === e.target.value);
                  if (state) setFormData({ ...formData, address: { ...formData.address, state: state.name, stateCode: state.code } });
                }}>
                {INDIAN_STATES.map(s => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Pin Code</label>
              <input required type="text" maxLength={6} className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 font-mono" value={formData.address.pincode} onChange={e => updateAddress('pincode', e.target.value)} />
            </div>
          </div>
          <SectionSaveButton />
        </div>

        {/* Bank Accounts */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-purple-500 rounded-full"></span>
            Bank Accounts
          </h2>
          
          <div className="space-y-4 mb-6">
            {formData.bankAccounts.map((account, index) => (
              <div key={index} className="p-4 border border-gray-200 rounded-xl bg-gray-50 flex justify-between items-start group">
                <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-sm">
                  <div>
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-wider block">Bank Name</span>
                    <span className="font-bold text-gray-800">{account.bankName}</span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-wider block">Account Number</span>
                    <span className="font-mono text-gray-700">{account.accountNumber}</span>
                  </div>
                  <div>
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-wider block">IFSC Code</span>
                    <span className="font-mono text-gray-700">{account.ifscCode}</span>
                  </div>
                   <div>
                    <span className="text-xs text-gray-400 font-bold uppercase tracking-wider block">Account Name</span>
                    <span className="text-gray-700">{account.accountName}</span>
                  </div>
                </div>
                <button 
                  type="button"
                  onClick={() => {
                    const newAccounts = [...formData.bankAccounts];
                    newAccounts.splice(index, 1);
                    setFormData({ ...formData, bankAccounts: newAccounts });
                  }}
                  className="text-gray-400 hover:text-red-500 p-2 rounded-lg hover:bg-red-50 transition"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                </button>
              </div>
            ))}
            
            {formData.bankAccounts.length === 0 && (
              <div className="text-center py-8 bg-gray-50 rounded-xl border-2 border-dashed border-gray-200">
                <p className="text-gray-400 text-sm font-medium">No bank accounts added yet.</p>
              </div>
            )}
          </div>

          <div className="bg-gray-50 p-5 rounded-xl border border-gray-200">
            <h3 className="text-xs font-black text-gray-400 uppercase tracking-widest mb-4">Add New Bank Account</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <input 
                  type="text" 
                  placeholder="Bank Name (e.g. HDFC Bank)"
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm"
                  id="new-bank-name"
                />
              </div>
              <div>
                <input 
                  type="text" 
                  placeholder="Account Number"
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono"
                  id="new-account-number"
                />
              </div>
              <div>
                <input 
                  type="text" 
                  placeholder="IFSC Code"
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono uppercase"
                  id="new-ifsc"
                />
              </div>
              <div>
                <input 
                  type="text" 
                  placeholder="Account Holder Name"
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm"
                  id="new-account-name"
                />
              </div>
               <div>
                <input 
                  type="text" 
                  placeholder="Branch Name"
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm"
                  id="new-branch-name"
                />
              </div>
              <div>
                <select 
                  className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm"
                  id="new-account-type"
                >
                  <option value="Current">Current</option>
                  <option value="Savings">Savings</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <button 
                  type="button"
                  onClick={() => {
                    const bankNameInput = document.getElementById('new-bank-name') as HTMLInputElement;
                    const accNumberInput = document.getElementById('new-account-number') as HTMLInputElement;
                    const ifscInput = document.getElementById('new-ifsc') as HTMLInputElement;
                    const accNameInput = document.getElementById('new-account-name') as HTMLInputElement;
                    const branchInput = document.getElementById('new-branch-name') as HTMLInputElement;
                    const typeInput = document.getElementById('new-account-type') as HTMLSelectElement;

                    if (bankNameInput.value && accNumberInput.value && ifscInput.value && accNameInput.value) {
                      const newAccount = {
                        bankName: bankNameInput.value,
                        accountNumber: accNumberInput.value,
                        ifscCode: ifscInput.value,
                        accountName: accNameInput.value,
                        branchName: branchInput.value,
                        accountType: typeInput.value
                      };
                      
                      setFormData({
                        ...formData,
                        bankAccounts: [...formData.bankAccounts, newAccount]
                      });

                      // Clear inputs
                      bankNameInput.value = '';
                      accNumberInput.value = '';
                      ifscInput.value = '';
                      accNameInput.value = '';
                      branchInput.value = '';
                    }
                  }}
                  className="w-full py-3 bg-gray-900 text-white rounded-xl font-bold hover:bg-gray-800 transition shadow-lg flex items-center justify-center gap-2"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" /></svg>
                  Add Bank Account
                </button>
              </div>
            </div>
          </div>
          <SectionSaveButton />
        </div>

        {/* Email Settings */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-blue-500 rounded-full"></span>
            Email Settings
          </h2>
          <div className="space-y-4">
              <div>
                  <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Default Message Template</label>
                  <div className="relative">
                      <textarea 
                          rows={6}
                          className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 text-sm font-medium"
                          value={formData.emailTemplate || ''}
                          onChange={(e) => setFormData({...formData, emailTemplate: e.target.value})}
                          placeholder="Enter your default email body..."
                      />
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                      Available placeholders: 
                      <span className="inline-block bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 font-mono mx-1">{'{type}'}</span>
                      <span className="inline-block bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 font-mono mx-1">{'{number}'}</span>
                      <span className="inline-block bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 font-mono mx-1">{'{amount}'}</span>
                      <span className="inline-block bg-gray-100 px-1.5 py-0.5 rounded text-gray-700 font-mono mx-1">{'{companyName}'}</span>
                  </p>
              </div>
          </div>
          <SectionSaveButton />
        </div>

        {/* Document Numbering Sequences */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-pink-500 rounded-full"></span>
            Document Numbering Sequences
          </h2>
          <div className="space-y-6">
            {['invoice', 'quotation', 'challan'].map((type) => {
              const key = `${type}Sequence` as keyof UserBusinessProfile;
              const seq = formData[key] as any || { prefix: type === 'invoice' ? 'CD' : type === 'quotation' ? 'QT' : 'DC', suffix: '', nextNumber: 1, padding: 4 };
              
              return (
                <div key={type} className="bg-gray-50 p-5 rounded-xl border border-gray-200">
                  <h3 className="text-xs font-black text-gray-800 uppercase tracking-widest mb-4 capitalize">{type} Sequence</h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Prefix</label>
                      <input 
                        type="text" 
                        className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono"
                        value={seq.prefix}
                        onChange={e => setFormData({ ...formData, [key]: { ...seq, prefix: e.target.value } })}
                        placeholder="e.g. INV-"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Suffix</label>
                      <input 
                        type="text" 
                        className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono"
                        value={seq.suffix}
                        onChange={e => setFormData({ ...formData, [key]: { ...seq, suffix: e.target.value } })}
                        placeholder="e.g. /23-24"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Padding (Zeros)</label>
                      <input 
                        type="number" 
                        min="0"
                        max="10"
                        className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono"
                        value={seq.padding}
                        onChange={e => setFormData({ ...formData, [key]: { ...seq, padding: Math.max(0, parseInt(e.target.value) || 0) } })}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Next Number</label>
                      <input 
                        type="number" 
                        min="1"
                        className="w-full p-3 border rounded-xl bg-white text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-200 text-sm font-mono"
                        value={seq.nextNumber}
                        onChange={e => setFormData({ ...formData, [key]: { ...seq, nextNumber: parseInt(e.target.value) || 1 } })}
                      />
                    </div>
                  </div>
                  <div className="mt-3 text-xs text-gray-500 flex items-center gap-2">
                    <span className="font-bold text-gray-700">Preview:</span>
                    <span className="font-mono bg-white px-2 py-1 rounded border border-gray-200">
                      {seq.prefix || ''}{seq.suffix || ''}{(seq.nextNumber || 1).toString().padStart(seq.padding || 0, '0')}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <SectionSaveButton />
        </div>

        {/* Terms and Conditions Settings */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-orange-500 rounded-full"></span>
            Terms & Conditions
          </h2>
          <div className="space-y-6">
              <div>
                  <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Default Invoice Terms</label>
                  <div className="relative">
                      <textarea 
                          rows={4}
                          className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 text-sm font-medium"
                          value={formData.defaultInvoiceTerms || ''}
                          onChange={(e) => setFormData({...formData, defaultInvoiceTerms: e.target.value})}
                          placeholder="Enter your default invoice terms..."
                      />
                  </div>
              </div>
              <div>
                  <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Default Quotation Terms</label>
                  <div className="relative">
                      <textarea 
                          rows={4}
                          className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 text-sm font-medium"
                          value={formData.defaultQuotationTerms || ''}
                          onChange={(e) => setFormData({...formData, defaultQuotationTerms: e.target.value})}
                          placeholder="Enter your default quotation terms..."
                      />
                  </div>
              </div>
              <div>
                  <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1.5">Default Delivery Challan Terms</label>
                  <div className="relative">
                      <textarea 
                          rows={4}
                          className="w-full p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 text-sm font-medium"
                          value={formData.defaultChallanTerms || ''}
                          onChange={(e) => setFormData({...formData, defaultChallanTerms: e.target.value})}
                          placeholder="Enter your default delivery challan terms..."
                      />
                  </div>
                  <p className="text-xs text-gray-500 mt-2">
                      These terms will be automatically applied to new documents. You can override them for individual documents.
                  </p>
              </div>
          </div>
          <SectionSaveButton />
        </div>

        {/* Data Management (Backup & Restore) */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-100">
          <h2 className="text-lg font-bold text-gray-800 mb-6 flex items-center gap-2">
            <span className="w-1.5 h-6 bg-blue-500 rounded-full"></span>
            Data Management (Backup & Restore)
          </h2>
          <div className="space-y-8">
            <div className="space-y-4">
              <p className="text-sm font-semibold text-gray-800">
                Manual Local Backup
              </p>
              <p className="text-xs text-gray-500">
                Download a complete backup of your local data, or restore from a previously downloaded file.
              </p>
              <div className="flex flex-col sm:flex-row gap-4">
                <button
                  type="button"
                  onClick={() => {
                  const backupData: Record<string, string> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    if (key && key.startsWith('bos_cloud_')) {
                      backupData[key] = localStorage.getItem(key) || '';
                    }
                  }
                  const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `craft_daddy_backup_${new Date().toISOString().split('T')[0]}.json`;
                  document.body.appendChild(a);
                  a.click();
                  document.body.removeChild(a);
                  URL.revokeObjectURL(url);
                }}
                className="px-4 py-2 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 transition flex items-center justify-center gap-2 flex-1"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                Backup (.json)
              </button>

              <button
                type="button"
                onClick={() => {
                  const flatten = (obj: any): any => {
                    let result: any = {};
                    for (const i in obj) {
                      if (typeof obj[i] === 'object' && obj[i] !== null && !Array.isArray(obj[i])) {
                        const temp = flatten(obj[i]);
                        for (const j in temp) {
                          result[i + '_' + j] = temp[j];
                        }
                      } else if (Array.isArray(obj[i])) {
                        // Keep simple array representations or serialize them nicely
                        result[i] = JSON.stringify(obj[i]);
                      } else {
                        result[i] = obj[i];
                      }
                    }
                    return result;
                  };

                  const getLocalDataArray = (key: string) => {
                    try {
                      const raw = localStorage.getItem(key);
                      if (!raw) return [];
                      const parsed = JSON.parse(raw);
                      const data = parsed.data !== undefined ? parsed.data : parsed;
                      if (Array.isArray(data)) {
                        return data.map(flatten);
                      }
                      return [flatten(data)]; // If it's a single object (like profile)
                    } catch (e) {
                      return [];
                    }
                  };

                  const wb = XLSX.utils.book_new();
                  
                  const invoices = getLocalDataArray('bos_cloud_invoices');
                  if(invoices.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invoices), "Invoices");
                  
                  const clients = getLocalDataArray('bos_cloud_clients');
                  if(clients.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(clients), "Clients");
                  
                  const leads = getLocalDataArray('bos_cloud_leads');
                  if(leads.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(leads), "Leads");
                  
                  const quotes = getLocalDataArray('bos_cloud_quotations');
                  if(quotes.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(quotes), "Quotations");

                  const challans = getLocalDataArray('bos_cloud_delivery_challans');
                  if(challans.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(challans), "Delivery Challans");

                  // In case there is no data at all
                  if (wb.SheetNames.length === 0) {
                     XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ Message: "No data found to backup" }]), "Backup");
                  }

                  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').split('T')[0];
                  XLSX.writeFile(wb, `CraftDaddy_Master_Backup_${timestamp}.xlsx`);
                }}
                className="px-4 py-2 bg-emerald-600 text-white rounded-xl font-bold hover:bg-emerald-700 transition flex items-center justify-center gap-2 flex-1"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3M3 17V7a2 2 0 012-2h6l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" /></svg>
                Backup (.xlsx)
              </button>
              
              <div className="relative flex-1">
                <input
                  type="file"
                  accept=".json, .xlsx, .xls"
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;

                    const reader = new FileReader();
                    
                    reader.onload = (event) => {
                      const buffer = event.target?.result as ArrayBuffer;
                      
                      // Try reading as JSON first by converting buffer to string
                      let isJson = false;
                      try {
                        const decoder = new TextDecoder('utf-8');
                        const text = decoder.decode(buffer);
                        
                        // Basic check if text looks like JSON
                        if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
                          const parsedData = JSON.parse(text);
                          isJson = true;
                          
                          const validKeys = Object.keys(parsedData).filter(k => k.startsWith('bos_cloud_'));
                          if (validKeys.length > 0) {
                            setBackupData(parsedData);
                            setSelectedRestoreKeys(validKeys);
                            setRestoreModalOpen(true);
                          } else {
                            alert('No valid backup data found in the JSON file.');
                          }
                        }
                      } catch (e) {
                        // Not a valid JSON, we will fall through and try Excel
                      }
                      
                      // If it wasn't JSON, try Excel
                      if (!isJson) {
                        try {
                          const data = new Uint8Array(buffer);
                          const workbook = XLSX.read(data, { type: 'array' });
                          
                          const sheetMap: Record<string, string> = {
                            "invoices": "bos_cloud_invoices",
                            "clients": "bos_cloud_clients",
                            "leads": "bos_cloud_leads",
                            "quotations": "bos_cloud_quotations",
                            "delivery challans": "bos_cloud_delivery_challans",
                            "delivery_challans": "bos_cloud_delivery_challans"
                          };

                          const parsedData: Record<string, string> = {};

                          for (const sheetName of workbook.SheetNames) {
                            const normalizedName = sheetName.trim().toLowerCase();
                            if (sheetMap[normalizedName]) {
                              const sheet = workbook.Sheets[sheetName];
                              const rawData = XLSX.utils.sheet_to_json(sheet);
                              
                              const unflatten = (obj: any): any => {
                                const result: any = {};
                                for (const key in obj) {
                                  let value = obj[key];
                                  if (typeof value === 'string' && (value.startsWith('[') || value.startsWith('{'))) {
                                    try { value = JSON.parse(value); } catch(e) {}
                                  }
                                  
                                  if (key.includes('_')) {
                                    const parts = key.split('_');
                                    let current = result;
                                    for (let i = 0; i < parts.length - 1; i++) {
                                      if (!current[parts[i]]) current[parts[i]] = {};
                                      current = current[parts[i]];
                                    }
                                    current[parts[parts.length - 1]] = value;
                                  } else {
                                    result[key] = value;
                                  }
                                }
                                return result;
                              };
                              
                              const processedData = rawData.map(unflatten);
                              parsedData[sheetMap[normalizedName]] = JSON.stringify(processedData);
                            }
                          }

                          const validKeys = Object.keys(parsedData);
                          if (validKeys.length > 0) {
                            setBackupData(parsedData);
                            setSelectedRestoreKeys(validKeys);
                            setRestoreModalOpen(true);
                          } else {
                            alert('No valid backup data found in the Excel file.');
                          }
                        } catch (error) {
                          alert('Failed to parse backup file. Please ensure it is a valid JSON or Excel Master Backup file.');
                        }
                      }
                    };
                    
                    reader.readAsArrayBuffer(file);
                    
                    if (e.target) {
                        e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  className="w-full px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold hover:bg-gray-200 transition flex items-center justify-center gap-2 border border-gray-300"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                  Restore Backup
                </button>
              </div>
            </div>

            <div className="pt-6 border-t border-gray-100 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                    Google Drive & Email Backup
                    {isDriveBackingUp && <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider animate-pulse">Backing up...</span>}
                    {isEmailingBackup && <span className="bg-purple-100 text-purple-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider animate-pulse">Sending...</span>}
                  </p>
                  <p className="text-xs text-gray-500 max-w-xl mt-1">
                    Securely connect to your Google Workspace to manually push backups to Google Drive or email the master .xlsx backup to your official email.
                  </p>
                </div>
              </div>
              <div className="flex gap-3 items-center">
                {needsAuth || !driveUser ? (
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={isLoggingIn}
                    className="px-4 py-2 border border-gray-300 rounded-xl font-bold hover:bg-gray-50 transition flex items-center justify-center gap-2 text-sm bg-white"
                  >
                    <svg className="w-5 h-5" viewBox="0 0 48 48">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"></path>
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"></path>
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"></path>
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"></path>
                      <path fill="none" d="M0 0h48v48H0z"></path>
                    </svg>
                    {isLoggingIn ? 'Connecting...' : 'Sign in with Google'}
                  </button>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-3 w-full">
                    <div className="flex items-center gap-2 bg-green-50 text-green-700 px-3 py-2 rounded-xl text-sm font-medium border border-green-100 flex-1 w-full sm:w-auto">
                      <div className="w-2 h-2 rounded-full bg-green-500"></div>
                      Connected as {driveUser.email || 'Google User'}
                    </div>
                    <div className="flex gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={handleDriveBackup}
                        disabled={isDriveBackingUp}
                        className="flex-1 sm:flex-none px-4 py-2 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 transition flex items-center justify-center gap-2"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                        {isDriveBackingUp ? 'Backing Up...' : 'Drive Backup'}
                      </button>
                      <button
                        type="button"
                        onClick={handleEmailBackup}
                        disabled={isEmailingBackup}
                        className="flex-1 sm:flex-none px-4 py-2 bg-purple-600 text-white rounded-xl font-bold hover:bg-purple-700 transition flex items-center justify-center gap-2"
                      >
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                        {isEmailingBackup ? 'Sending...' : 'Email Backup'}
                      </button>
                      <button
                        type="button"
                        onClick={() => { logout(); setNeedsAuth(true); setDriveUser(null); }}
                        className="px-4 py-2 bg-gray-100 text-gray-600 rounded-xl font-bold hover:bg-gray-200 transition"
                      >
                        Disconnect
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

            <div className="pt-6 border-t border-gray-100 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                    Auto-Sync Webhook (Zapier, Make, Google Apps Script)
                    {webhookSyncStatus === 'syncing' && <span className="bg-yellow-100 text-yellow-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider animate-pulse">Syncing...</span>}
                    {webhookSyncStatus === 'success' && <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">Success</span>}
                    {webhookSyncStatus === 'error' && <span className="bg-red-100 text-red-800 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">Failed</span>}
                  </p>
                  <p className="text-xs text-gray-500 max-w-xl mt-1">
                    Enter a Webhook URL. The app will automatically push your latest data as a JSON payload to this URL in the background whenever changes are saved.
                  </p>
                </div>
              </div>
              <div className="flex gap-3">
                <input
                  type="url"
                  placeholder="https://hooks.zapier.com/..."
                  className="flex-1 p-3 border rounded-xl bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-indigo-500 transition border-gray-100 text-sm font-medium"
                  value={localStorage.getItem('bos_cloud_webhook_url') || ''}
                  onChange={(e) => {
                    localStorage.setItem('bos_cloud_webhook_url', e.target.value);
                    // Force a re-render to update the value visually
                    setFormData({...formData}); 
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const url = localStorage.getItem('bos_cloud_webhook_url');
                    if (!url) return alert('Please enter a Webhook URL first.');
                    alert('Webhook URL saved! Your data will now automatically sync when you make changes.');
                  }}
                  className="px-6 py-2 bg-indigo-100 text-indigo-700 rounded-xl font-bold hover:bg-indigo-200 transition"
                >
                  Save URL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const url = localStorage.getItem('bos_cloud_webhook_url');
                    if (!url) return alert('Please enter a Webhook URL first.');
                    if (confirm('A Webhook URL expects to be sent a JSON post payload. A direct Google Sheets link will NOT work here. You must use Zapier, Make, or a custom Google Apps Script Web App.\n\nAre you sure you want to force sync to this URL?')) {
                      StorageService.forceWebhookSync();
                    }
                  }}
                  className="px-6 py-2 bg-gray-900 text-white rounded-xl font-bold hover:bg-gray-800 transition shadow flex gap-2 items-center"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                  Sync Now
                </button>
              </div>
              {webhookLastSync && (
                <p className="text-[10px] text-gray-400 font-medium">Last attempted sync: {new Date(webhookLastSync).toLocaleString()}</p>
              )}
              <div className="bg-yellow-50 text-yellow-800 p-4 rounded-xl border border-yellow-200 mt-4 text-xs shadow-sm space-y-2">
                 <strong className="block mb-1">🚨 Important: Direct Google Sheets links WILL NOT WORK.</strong>
                 You cannot just paste `https://docs.google.com/spreadsheets/d/...` into this field. A webhook URL must be designed to receive an automated `POST` request containing JSON data.
                 
                 <div className="mt-2 font-bold font-sm">How to sync to Google Sheets:</div>
                 <div>
                   <span>1. <strong>Easy:</strong> Go to <a href="https://zapier.com/" target="_blank" rel="noreferrer" className="underline font-bold text-yellow-900">Zapier.com</a> or <a href="https://make.com/" target="_blank" rel="noreferrer" className="underline font-bold text-yellow-900">Make.com</a>, create a "Webhook" trigger, and paste the URL they give you here.</span>
                 </div>
                 <div>
                   <span>2. <strong>Free & Supported (Apps Script):</strong> Open your Google Sheet, click "Extensions &gt; Apps Script", paste the code below, and Deploy it as a Web App (Access: Anyone). Set your Web App URL above!</span>
                   <pre className="bg-yellow-900 text-yellow-50 p-2 text-[10px] rounded mt-2 overflow-x-auto select-all">
{`function doPost(e) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var contents = e.postData ? e.postData.contents : "{}";
    var payload = JSON.parse(contents);
    
    // For each data type, create/update a sheet
    for (var key in payload) {
      if (key === 'bos_cloud_business_profile' || !Array.isArray(payload[key]) || payload[key].length === 0) continue;
      var sheetName = key.replace('bos_cloud_', '');
      var sheet = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
      
      sheet.clear();
      var headers = Object.keys(payload[key][0]);
      sheet.appendRow(headers);
      
      var rows = [];
      for (var i = 0; i < payload[key].length; i++) {
        var row = [];
        for (var j = 0; j < headers.length; j++) {
           var val = payload[key][i][headers[j]];
           if (typeof val === 'object') val = JSON.stringify(val);
           if (typeof val === 'string' && val.length > 40000) val = val.substring(0, 40000) + "...[truncated]";
           row.push(val);
        }
        rows.push(row);
      }
      if (rows.length > 0) sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
    }
    return ContentService.createTextOutput("Success").setMimeType(ContentService.MimeType.TEXT);
  } catch (err) {
    return ContentService.createTextOutput("Error").setMimeType(ContentService.MimeType.TEXT);
  }
}`}
                   </pre>
                 </div>
              </div>
            </div>
          </div>
        </div>

      </form>

      {restoreModalOpen && backupData && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 animate-in zoom-in-95 duration-200">
            <h3 className="text-xl font-bold text-gray-900 mb-2">Preview & Restore Backup</h3>
            <p className="text-sm text-gray-500 mb-4">Select the data categories you want to restore.</p>
            
            <div className="flex gap-4 mb-6 p-4 bg-gray-50 rounded-xl border border-gray-100">
              <label className="flex items-start gap-2 cursor-pointer flex-1">
                <input 
                  type="radio" 
                  name="restoreMode" 
                  value="merge" 
                  checked={restoreMode === 'merge'} 
                  onChange={() => setRestoreMode('merge')}
                  className="mt-1 text-indigo-600 focus:ring-indigo-500"
                />
                <div>
                  <span className="block font-bold text-sm text-gray-900">Merge Data</span>
                  <span className="block text-xs text-gray-500 mt-0.5">Keeps your existing current data and adds only missing records from the backup.</span>
                </div>
              </label>
              <label className="flex items-start gap-2 cursor-pointer flex-1">
                <input 
                  type="radio" 
                  name="restoreMode" 
                  value="overwrite" 
                  checked={restoreMode === 'overwrite'} 
                  onChange={() => setRestoreMode('overwrite')}
                  className="mt-1 text-red-600 focus:ring-red-500"
                />
                <div>
                  <span className="block font-bold text-sm text-gray-900">Overwrite</span>
                  <span className="block text-xs text-gray-500 mt-0.5">Completely replaces existing data with the backup.</span>
                </div>
              </label>
            </div>

            <div className="space-y-3 max-h-[40vh] overflow-y-auto mb-6 pr-2 custom-scrollbar">
              {Object.keys(backupData).filter(k => k.startsWith('bos_cloud_')).map(key => {
                const isSelected = selectedRestoreKeys.includes(key);
                
                // Format name and count
                let name = key.replace('bos_cloud_', '').replace(/_/g, ' ');
                name = name.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
                
                let countText = '';
                try {
                  const raw = backupData[key];
                  const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                  const data = parsed.data !== undefined ? parsed.data : parsed;
                  if (Array.isArray(data)) {
                    countText = `${data.length} records`;
                  } else if (typeof data === 'object' && data !== null) {
                    countText = `Settings object`;
                  }
                } catch (e) {}

                return (
                  <label key={key} className={`flex items-center justify-between p-3 rounded-xl border cursor-pointer transition-all ${isSelected ? 'border-indigo-500 bg-indigo-50/50' : 'border-gray-200 hover:bg-gray-50'}`}>
                    <div className="flex items-center gap-3">
                      <input 
                        type="checkbox" 
                        className="w-5 h-5 text-indigo-600 rounded border-gray-300 focus:ring-indigo-500"
                        checked={isSelected}
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedRestoreKeys(prev => [...prev, key]);
                          } else {
                            setSelectedRestoreKeys(prev => prev.filter(k => k !== key));
                          }
                        }}
                      />
                      <span className="font-semibold text-gray-700">{name}</span>
                    </div>
                    <span className="text-xs font-medium text-gray-500 bg-white px-2 py-1 rounded-md shadow-sm border border-gray-100">{countText}</span>
                  </label>
                );
              })}
            </div>

            <div className="flex gap-3 pt-4 border-t border-gray-100">
              <button 
                type="button"
                onClick={() => { setRestoreModalOpen(false); setBackupData(null); }}
                className="flex-1 px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold hover:bg-gray-200 transition"
                disabled={isRestoring}
              >
                Cancel
              </button>
              <button 
                type="button"
                disabled={selectedRestoreKeys.length === 0 || isRestoring}
                onClick={async () => {
                  setIsRestoring(true);
                  let restoredCount = 0;
                  for (const key of selectedRestoreKeys) {
                    const raw = backupData[key];
                    if (raw) {
                      try {
                        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
                        let dataToSave = parsed.data !== undefined ? parsed.data : parsed;
                        
                        if (restoreMode === 'merge' && Array.isArray(dataToSave)) {
                          const currentDataStr = localStorage.getItem(key);
                          if (currentDataStr) {
                             const currentParsed = JSON.parse(currentDataStr);
                             const currentArr = currentParsed.data !== undefined ? currentParsed.data : currentParsed;
                             if (Array.isArray(currentArr)) {
                                 const mergedMap = new Map();
                                 // Add backup items first
                                 dataToSave.forEach(item => {
                                    if (item && item.id) mergedMap.set(item.id, item);
                                 });
                                 // Overwrite/Keep existing current items
                                 currentArr.forEach(item => {
                                    if (item && item.id) mergedMap.set(item.id, item);
                                 });
                                 dataToSave = Array.from(mergedMap.values());
                             }
                          }
                        }

                        // Use StorageService.save to ensure it gets a new timestamp and syncs to cloud
                        await StorageService.save(key, dataToSave);
                        restoredCount++;
                      } catch (e) {
                        console.error("Failed to restore key:", key, e);
                      }
                    }
                  }
                  alert(`Successfully restored ${restoredCount} categories. The application will now reload.`);
                  window.location.reload();
                }}
                className="flex-1 px-4 py-2 bg-indigo-600 text-white rounded-xl font-bold hover:bg-indigo-700 transition disabled:opacity-50 flex justify-center items-center gap-2"
              >
                {isRestoring ? (
                  <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div> Restoring...</>
                ) : (
                  `Restore Selected (${selectedRestoreKeys.length})`
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Settings;