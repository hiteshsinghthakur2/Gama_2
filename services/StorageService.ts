import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Global state for sync tracking
let _supabase: SupabaseClient | null = null;
let lastSyncTime: Date | null = null;
let lastSyncError: string | null = null;
let syncStatus: 'idle' | 'syncing' | 'success' | 'error' = 'idle';

// Helper to get or init client
export const getClient = (): SupabaseClient | null => {
  if (_supabase) return _supabase;

  const metaEnv = (typeof import.meta !== 'undefined' && (import.meta as any).env) ? (import.meta as any).env : {};
  let url = (window as any).SUPABASE_URL || metaEnv.VITE_SUPABASE_URL || (typeof process !== 'undefined' && process.env.SUPABASE_URL);
  let key = (window as any).SUPABASE_ANON_KEY || metaEnv.VITE_SUPABASE_ANON_KEY || (typeof process !== 'undefined' && process.env.SUPABASE_ANON_KEY);

  if (!url || !key) {
    try {
      const configStr = localStorage.getItem('SUPABASE_CONFIG');
      if (configStr) {
        const config = JSON.parse(configStr);
        if (config?.url && config?.key) {
          url = config.url;
          key = config.key;
          (window as any).SUPABASE_URL = url;
          (window as any).SUPABASE_ANON_KEY = key;
        }
      }
    } catch (e) {}
  }

  if (url && key) {
    try {
      const cleanUrl = String(url).trim().replace(/\/+$/, '');
      const cleanKey = String(key).trim();
      _supabase = createClient(cleanUrl, cleanKey);
      return _supabase;
    } catch (e: any) {
      console.warn("Supabase Initialization Failed:", e);
      lastSyncError = e?.message || "Invalid Supabase URL or Key format";
      return null;
    }
  }
  return null;
};

export const setSupabaseConfig = (url: string | null, key: string | null) => {
  if (!url || !key) {
    _supabase = null;
    (window as any).SUPABASE_URL = '';
    (window as any).SUPABASE_ANON_KEY = '';
    localStorage.removeItem('SUPABASE_CONFIG');
    syncStatus = 'idle';
    lastSyncError = null;
    window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'idle' } }));
    return null;
  }
  const cleanUrl = url.trim().replace(/\/+$/, '');
  const cleanKey = key.trim();
  (window as any).SUPABASE_URL = cleanUrl;
  (window as any).SUPABASE_ANON_KEY = cleanKey;
  localStorage.setItem('SUPABASE_CONFIG', JSON.stringify({ url: cleanUrl, key: cleanKey }));
  _supabase = createClient(cleanUrl, cleanKey);
  syncStatus = 'idle';
  lastSyncError = null;
  window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'idle' } }));
  return _supabase;
};

let webhookSyncTimeout: any = null;

const triggerWebhookSync = () => {
  const webhookUrl = localStorage.getItem('bos_cloud_webhook_url');
  if (!webhookUrl) return;

  if (webhookSyncTimeout) clearTimeout(webhookSyncTimeout);
  
  webhookSyncTimeout = setTimeout(async () => {
    try {
      localStorage.setItem('bos_cloud_webhook_sync_status', 'syncing');
      window.dispatchEvent(new Event('webhook-sync-update'));

      const payload: Record<string, any> = {};
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('bos_cloud_') && key !== 'bos_cloud_webhook_url' && key !== 'bos_cloud_webhook_sync_status' && key !== 'bos_cloud_webhook_last_sync') {
          try {
            const raw = localStorage.getItem(key);
            if (raw) {
              const parsed = JSON.parse(raw);
              let dataToSync = parsed.data !== undefined ? parsed.data : parsed;
              
              if (key === 'bos_cloud_business_profile' && dataToSync && dataToSync.logoUrl) {
                dataToSync = { ...dataToSync };
                delete dataToSync.logoUrl;
              }
              
              payload[key] = dataToSync;
            }
          } catch(e) {}
        }
      }
      
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        mode: 'no-cors'
      });
      localStorage.setItem('bos_cloud_webhook_sync_status', 'success');
      localStorage.setItem('bos_cloud_webhook_last_sync', new Date().toISOString());
      window.dispatchEvent(new Event('webhook-sync-update'));
    } catch (e) {
      console.warn('Failed to sync to webhook', e);
      localStorage.setItem('bos_cloud_webhook_sync_status', 'error');
      localStorage.setItem('bos_cloud_webhook_last_sync', new Date().toISOString());
      window.dispatchEvent(new Event('webhook-sync-update'));
    }
  }, 3000);
};

export const StorageService = {
  isCloudEnabled: () => !!getClient(),
  
  getSyncInfo: () => ({
    status: syncStatus,
    lastSync: lastSyncTime,
    lastError: lastSyncError,
    enabled: !!getClient()
  }),

  disconnectCloud() {
    setSupabaseConfig(null, null);
  },

  async testConnection(customUrl?: string, customKey?: string): Promise<{ success: boolean; message: string; code?: string }> {
    let client: SupabaseClient | null = null;
    if (customUrl && customKey) {
      try {
        const cleanUrl = customUrl.trim().replace(/\/+$/, '');
        const cleanKey = customKey.trim();
        client = createClient(cleanUrl, cleanKey);
      } catch (e: any) {
        return { success: false, message: `Invalid Supabase configuration: ${e.message || 'Syntax error'}` };
      }
    } else {
      client = getClient();
    }
    
    if (!client) {
      return { success: false, message: 'No Supabase credentials provided. Enter your Project URL and Anon Key.' };
    }
    
    try {
      // Step 1: Check table presence and read access
      const { data, error: selectError } = await client
        .from('user_data')
        .select('key_id')
        .limit(1);
      
      if (selectError) {
        const msg = selectError.message || '';
        const code = selectError.code || '';
        if (code === '42P01' || msg.includes('does not exist') || msg.includes('schema cache')) {
          return { 
            success: false, 
            code: 'TABLE_MISSING',
            message: "Table 'user_data' is missing in Supabase. Please copy and run the SQL Script in your Supabase SQL Editor." 
          };
        }
        if (code === '42501' || msg.toLowerCase().includes('row-level security') || msg.toLowerCase().includes('policy')) {
          return { 
            success: false, 
            code: 'RLS_BLOCKED',
            message: "Row-Level Security (RLS) is blocking access. Please run the updated SQL Script in your Supabase SQL Editor to allow anonymous sync." 
          };
        }
        return { 
          success: false, 
          code, 
          message: selectError.message || 'Error querying Supabase user_data table.' 
        };
      }

      // Step 2: Probe write/upsert test to ensure writing works with 'admin-1'
      const probeKey = '__sync_test_probe__';
      const probeTimestamp = new Date().toISOString();
      const { error: upsertError } = await client
        .from('user_data')
        .upsert({ 
          user_id: 'admin-1', 
          key_id: probeKey, 
          content: { probe: true }, 
          updated_at: probeTimestamp 
        }, { onConflict: 'user_id,key_id' });

      if (upsertError) {
        const msg = upsertError.message || '';
        const code = upsertError.code || '';
        if (code === '22P02' || msg.includes('type uuid')) {
          return {
            success: false,
            code: 'UUID_ERROR',
            message: "Column 'user_id' in Supabase was created as UUID instead of TEXT. Please run the updated SQL Script to convert it to TEXT."
          };
        }
        if (code === '23503' || msg.includes('foreign key constraint')) {
          return {
            success: false,
            code: 'FK_ERROR',
            message: "Foreign key constraint on auth.users is blocking saves. Run the updated SQL Script to drop the foreign key constraint."
          };
        }
        if (code === '42501' || msg.toLowerCase().includes('row-level security') || msg.toLowerCase().includes('policy')) {
          return {
            success: false,
            code: 'RLS_WRITE_BLOCKED',
            message: "Row-Level Security (RLS) prevents saving data. Please run the updated SQL Script in your Supabase SQL Editor."
          };
        }
        return {
          success: false,
          code,
          message: upsertError.message || 'Write permission was denied by Supabase.'
        };
      }

      // Clean up test probe record
      try {
        await client.from('user_data').delete().eq('user_id', 'admin-1').eq('key_id', probeKey);
      } catch (cleanErr) {}

      return { success: true, message: 'Connected to Supabase! Read & write permissions verified.' };
    } catch (e: any) {
      const errMsg = e?.message || '';
      if (errMsg.includes('Failed to fetch') || errMsg.includes('503') || errMsg.includes('NetworkError') || errMsg.includes('timeout')) {
        return {
          success: false,
          code: 'PROJECT_PAUSED_OR_OFFLINE',
          message: 'Could not reach Supabase. Your project might be paused due to inactivity. Go to your Supabase Dashboard and click "Resume project".'
        };
      }
      return { 
        success: false, 
        message: e.message || 'Could not connect to Supabase. Please verify your Project URL and network connection.' 
      };
    }
  },

  async retrySync(): Promise<boolean> {
    const client = getClient();
    if (!client) return false;

    syncStatus = 'syncing';
    lastSyncError = null;
    window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'syncing' } }));

    const test = await this.testConnection();
    if (!test.success) {
      syncStatus = 'error';
      lastSyncError = test.message;
      window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'error', error: test.message } }));
      return false;
    }

    const keysToSync = [
      'bos_cloud_business_profile',
      'bos_cloud_invoices',
      'bos_cloud_quotations',
      'bos_cloud_delivery_challans',
      'bos_cloud_leads',
      'bos_cloud_clients',
      'bos_cloud_users'
    ];

    try {
      for (const k of keysToSync) {
        const item = localStorage.getItem(k);
        if (item) {
          try {
            const parsed = JSON.parse(item);
            const data = parsed.data !== undefined ? parsed.data : parsed;
            await this.save(k, data);
          } catch(e) {}
        }
      }
      syncStatus = 'success';
      lastSyncError = null;
      lastSyncTime = new Date();
      window.dispatchEvent(new CustomEvent('sync-status-change', { 
        detail: { status: 'success', time: lastSyncTime } 
      }));
      return true;
    } catch (e: any) {
      syncStatus = 'error';
      lastSyncError = e?.message || 'Sync failed';
      window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'error', error: lastSyncError } }));
      return false;
    }
  },

  forceWebhookSync: () => {
    triggerWebhookSync();
  },

  async save(key: string, data: any) {
    const timestamp = new Date().toISOString();
    // Always save local first, with timestamp
    localStorage.setItem(key, JSON.stringify({ data, timestamp }));
    
    triggerWebhookSync();

    const client = getClient();
    if (client) {
      try {
        const currentUserId = 'admin-1';

        syncStatus = 'syncing';
        window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'syncing' } }));

        const { error } = await client
          .from('user_data')
          .upsert({ 
            user_id: currentUserId,
            key_id: key, 
            content: data, 
            updated_at: timestamp 
          }, { onConflict: 'user_id,key_id' });

        if (error) {
          throw new Error(error.message || `Supabase error (${error.code})`);
        }
        
        syncStatus = 'success';
        lastSyncError = null;
        lastSyncTime = new Date();
        window.dispatchEvent(new CustomEvent('sync-status-change', { 
          detail: { status: 'success', time: lastSyncTime } 
        }));
      } catch (e: any) {
        let msg = e?.message || (typeof e === 'string' ? e : 'Unknown cloud sync error');
        if (msg.includes('Failed to fetch') || msg.includes('503')) {
          msg = 'Could not reach Supabase. Check if your project is paused in the Supabase Dashboard.';
        }
        console.warn("Cloud Sync Error:", msg, e);
        syncStatus = 'error';
        lastSyncError = msg;
        window.dispatchEvent(new CustomEvent('sync-status-change', { detail: { status: 'error', error: msg } }));
      }
    }
  },

  async load(key: string, defaultValue: any) {
    const savedStr = localStorage.getItem(key);
    let localData = null;
    let localTimestamp = null;
    
    if (savedStr) {
      try {
        const parsed = JSON.parse(savedStr);
        if (parsed && typeof parsed === 'object' && 'timestamp' in parsed && 'data' in parsed) {
          localData = parsed.data;
          localTimestamp = parsed.timestamp;
        } else {
          localData = parsed;
          localTimestamp = new Date(0).toISOString();
        }
      } catch (e) {
        localData = defaultValue;
      }
    }

    const client = getClient();
    if (client) {
      try {
        const currentUserId = 'admin-1';
        
        const { data, error } = await client
          .from('user_data')
          .select('content, updated_at')
          .eq('user_id', currentUserId)
          .eq('key_id', key)
          .single();
          
        if (!error && data) {
          const isLocalEmpty = !localData || (Array.isArray(localData) && localData.length === 0);
          
          if (isLocalEmpty || !localTimestamp || new Date(data.updated_at) >= new Date(localTimestamp)) {
            localStorage.setItem(key, JSON.stringify({ data: data.content, timestamp: data.updated_at }));
            return data.content;
          } else {
            this.save(key, localData);
            return localData;
          }
        }
      } catch (e: any) {
        console.warn("Cloud load failed, falling back to local:", e);
      }
    }

    return localData !== null ? localData : defaultValue;
  }
};
