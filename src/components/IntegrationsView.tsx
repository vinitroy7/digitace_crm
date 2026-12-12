import React, { useEffect, useState } from 'react';
import { CheckCircle2, Code2, Copy, Globe, RefreshCw, ShieldAlert, Trash2, Webhook } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';

export function IntegrationsView() {
  const { apiFetch, hasPermission } = useAuth();
  const [integrations, setIntegrations] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [selectedPlatform, setSelectedPlatform] = useState<string>('meta_ads');
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Config & Account Form States
  const [cfgInput, setCfgInput] = useState<Record<string, string>>({});
  const [accForm, setAccForm] = useState({ accountName: '', externalAccountId: '', pageId: '', accessToken: '' });
  const [snippetLang, setSnippetLang] = useState<'html' | 'js' | 'php' | 'wordpress'>('js');

  const loadData = async () => {
    const res = await apiFetch('/api/integrations');
    if (res.ok) {
      const j = await res.json();
      setIntegrations(j.integrations || []);
      setAccounts(j.accounts || []);
      setLogs(j.logs || []);
      setWebhooks(j.webhookEvents || []);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const currentInteg = integrations.find((i) => i.platform === selectedPlatform);
  const currentAccounts = accounts.filter((a) => currentInteg && a.integrationId === currentInteg.id);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const res = await apiFetch(`/api/integrations/${selectedPlatform}/config`, {
        method: 'PATCH',
        body: JSON.stringify({ configJson: cfgInput }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setStatusMessage('Configuration saved. Click "Verify Connection" to test live API credentials.');
      setCfgInput({});
      loadData();
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const res = await apiFetch(`/api/integrations/${selectedPlatform}/verify`, { method: 'POST' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.message || j.error || 'Verification failed');
      setStatusMessage(j.message);
      loadData();
    } catch (err: any) {
      setErrorMessage(err.message);
      loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleManualSync = async () => {
    setBusy(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      const res = await apiFetch(`/api/integrations/${selectedPlatform}/sync`, { method: 'POST' });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'Sync failed');
      setStatusMessage(
        `Sync completed: ${j.recordsProcessed} processed, ${j.recordsCreated} created, ${j.recordsDuplicate} duplicates skipped.`
      );
      loadData();
    } catch (err: any) {
      setErrorMessage(err.message);
      loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMessage('');
    try {
      const res = await apiFetch(`/api/integrations/${selectedPlatform}/accounts`, {
        method: 'POST',
        body: JSON.stringify(accForm),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setAccForm({ accountName: '', externalAccountId: '', pageId: '', accessToken: '' });
      setStatusMessage('Account added. Run "Verify Connection" to validate token.');
      loadData();
    } catch (err: any) {
      setErrorMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAccount = async (id: number) => {
    await apiFetch(`/api/integrations/accounts/${id}`, { method: 'DELETE' });
    loadData();
  };

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://crm.digitacetechsolutions.com';

  const codeSnippets: Record<string, string> = {
    js: `fetch('${baseUrl}/api/v1/leads', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': 'YOUR_DIGITACE_API_KEY'
  },
  body: JSON.stringify({
    name: formData.name,
    phone: formData.phone,
    email: formData.email,
    service: 'Enterprise CRM Implementation',
    utm_source: new URLSearchParams(location.search).get('utm_source'),
    utm_campaign: new URLSearchParams(location.search).get('utm_campaign')
  })
});`,
    html: `<form id="digitace-lead-form">
  <input type="text" name="name" placeholder="Full Name" required />
  <input type="tel" name="phone" placeholder="Phone Number" required />
  <input type="email" name="email" placeholder="Work Email" />
  <input type="text" name="website_hp" style="display:none" tabindex="-1" autocomplete="off" />
  <button type="submit">Request Consultation</button>
</form>
<script>
document.getElementById('digitace-lead-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = Object.fromEntries(new FormData(e.target));
  await fetch('${baseUrl}/api/v1/leads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': 'YOUR_DIGITACE_API_KEY' },
    body: JSON.stringify(fd)
  });
});
</script>`,
    php: `<?php
$ch = curl_init('${baseUrl}/api/v1/leads');
curl_setopt($ch, CURLOPT_HTTPHEADER, [
  'Content-Type: application/json',
  'x-api-key: YOUR_DIGITACE_API_KEY'
]);
curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode([
  'name' => $_POST['name'],
  'phone' => $_POST['phone'],
  'email' => $_POST['email'] ?? '',
  'source' => 'PHP Website Form'
]));
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$response = curl_exec($ch);
curl_close($ch);`,
    wordpress: `// Add to WordPress theme functions.php (Contact Form 7 / Elementor hook)
add_action('wpcf7_mail_sent', function($contact_form) {
  $submission = WPCF7_Submission::get_instance();
  $data = $submission->get_posted_data();
  wp_remote_post('${baseUrl}/api/v1/leads', [
    'headers' => ['Content-Type' => 'application/json', 'x-api-key' => 'YOUR_DIGITACE_API_KEY'],
    'body' => wp_json_encode([
      'name' => $data['your-name'] ?? '',
      'phone' => $data['your-phone'] ?? '',
      'email' => $data['your-email'] ?? '',
      'source' => 'WordPress Website'
    ])
  ]);
});`,
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Lead Source Integrations & Webhooks</h1>
        <p className="text-sm text-slate-500">
          Connect Meta Ads, Google Ads, LinkedIn, Justdial, IndiaMART, and external websites with live verification
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Platform Selector List */}
        <div className="space-y-2">
          {integrations.map((integ) => (
            <button
              key={integ.platform}
              type="button"
              onClick={() => {
                setSelectedPlatform(integ.platform);
                setStatusMessage('');
                setErrorMessage('');
              }}
              className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                selectedPlatform === integ.platform
                  ? 'bg-white border-[#FF4638] ring-1 ring-[#FF4638]'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <p className="font-semibold text-xs text-slate-900">{integ.displayName}</p>
              <div className="flex items-center justify-between mt-1.5 text-[11px]">
                <span className="text-slate-400">{integ.authType}</span>
                <span
                  className={`font-medium ${
                    integ.status === 'verified'
                      ? 'text-emerald-700'
                      : integ.status === 'error'
                        ? 'text-red-600'
                        : 'text-slate-500'
                  }`}
                >
                  {integ.status === 'verified'
                    ? 'Verified Live'
                    : integ.status === 'error'
                      ? 'Verification Error'
                      : 'Not Configured'}
                </span>
              </div>
            </button>
          ))}
        </div>

        {/* Selected Integration Configuration */}
        <div className="lg:col-span-3 space-y-6">
          {currentInteg && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">{currentInteg.displayName}</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Status: <strong className="text-slate-800">{currentInteg.status}</strong>
                    {currentInteg.lastSyncAt && ` · Last sync: ${new Date(currentInteg.lastSyncAt).toLocaleString()}`}
                  </p>
                </div>

                {hasPermission('integrations:manage') && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleVerify}
                      className="flex items-center gap-1.5 px-3.5 py-2 border border-slate-300 rounded-lg text-xs font-medium hover:bg-slate-50 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Verify Connection
                    </button>
                    {['meta_ads', 'indiamart', 'linkedin_ads'].includes(selectedPlatform) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleManualSync}
                        className="flex items-center gap-1.5 px-3.5 py-2 bg-[#FF4638] text-white rounded-lg text-xs font-medium hover:bg-[#E5382B] cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                        Sync Now
                      </button>
                    )}
                  </div>
                )}
              </div>

              {statusMessage && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg">
                  {statusMessage}
                </div>
              )}
              {(errorMessage || currentInteg.lastError) && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMessage || currentInteg.lastError}</span>
                </div>
              )}

              {/* Webhook Callback Info */}
              {['meta_ads', 'google_ads', 'linkedin_ads', 'justdial', 'whatsapp_cloud', 'razorpay'].includes(selectedPlatform) && (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                  <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Webhook className="w-3.5 h-3.5 text-[#FF4638]" /> Webhook Receiver URL
                  </p>
                  <p className="font-mono text-slate-700 break-all">
                    {baseUrl}/api/webhooks/{selectedPlatform.replace('_ads', '').replace('_cloud', '').replace('google', 'google-ads')}
                  </p>
                </div>
              )}

              {/* Website Capture API Snippets */}
              {selectedPlatform === 'website_api' && (
                <div className="space-y-3 text-xs">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <p className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-[#FF4638]" /> Endpoint: POST {baseUrl}/api/v1/leads
                    </p>
                    <p className="text-slate-500 mt-1">
                      Generate an API key under Administration &gt; API Keys, then embed any snippet below on WordPress, Shopify, PHP, or React sites.
                    </p>
                  </div>

                  <div className="flex items-center justify-between">
                    <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                      {(['js', 'html', 'php', 'wordpress'] as const).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setSnippetLang(lang)}
                          className={`px-3 py-1 rounded-md font-medium uppercase cursor-pointer ${
                            snippetLang === lang ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                          }`}
                        >
                          {lang}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(codeSnippets[snippetLang])}
                      className="flex items-center gap-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" /> Copy Snippet
                    </button>
                  </div>

                  <pre className="p-4 bg-slate-900 text-slate-100 rounded-lg overflow-x-auto font-mono text-[11px] leading-relaxed">
                    {codeSnippets[snippetLang]}
                  </pre>
                </div>
              )}

              {/* Platform Credential Config Form */}
              {selectedPlatform !== 'website_api' && hasPermission('integrations:manage') && (
                <form onSubmit={handleSaveConfig} className="space-y-3 text-xs">
                  <h4 className="font-semibold text-slate-900">Platform Credentials & Secrets</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {selectedPlatform === 'meta_ads' && (
                      <>
                        <FieldInput label="Meta App ID" value={cfgInput.appId || currentInteg.configJson?.appId || ''} onChange={(v) => setCfgInput({ ...cfgInput, appId: v })} />
                        <FieldInput label="Meta App Secret" type="password" value={cfgInput.appSecret || ''} placeholder={currentInteg.configJson?.appSecret || 'Enter Meta App Secret'} onChange={(v) => setCfgInput({ ...cfgInput, appSecret: v })} />
                        <FieldInput label="Webhook Verify Token" value={cfgInput.verifyToken || ''} placeholder={currentInteg.configJson?.verifyToken || 'Custom verify token'} onChange={(v) => setCfgInput({ ...cfgInput, verifyToken: v })} />
                      </>
                    )}
                    {selectedPlatform === 'google_ads' && (
                      <>
                        <FieldInput label="Google Ads Customer ID" value={cfgInput.customerId || currentInteg.configJson?.customerId || ''} onChange={(v) => setCfgInput({ ...cfgInput, customerId: v })} />
                        <FieldInput label="Lead Form Webhook Key (google_key)" type="password" value={cfgInput.googleKey || ''} placeholder={currentInteg.configJson?.googleKey || 'Enter Google webhook key'} onChange={(v) => setCfgInput({ ...cfgInput, googleKey: v })} />
                      </>
                    )}
                    {selectedPlatform === 'linkedin_ads' && (
                      <>
                        <FieldInput label="LinkedIn Client ID" value={cfgInput.clientId || currentInteg.configJson?.clientId || ''} onChange={(v) => setCfgInput({ ...cfgInput, clientId: v })} />
                        <FieldInput label="LinkedIn Client Secret" type="password" value={cfgInput.appSecret || ''} placeholder="Enter Client Secret" onChange={(v) => setCfgInput({ ...cfgInput, appSecret: v })} />
                      </>
                    )}
                    {selectedPlatform === 'indiamart' && (
                      <>
                        <FieldInput label="Registered Mobile Number" value={cfgInput.mobileNumber || currentInteg.configJson?.mobileNumber || ''} onChange={(v) => setCfgInput({ ...cfgInput, mobileNumber: v })} />
                        <FieldInput label="IndiaMART CRM Pull Key" type="password" value={cfgInput.crmKey || ''} placeholder={currentInteg.configJson?.crmKey || 'Enter glusr_crm_key'} onChange={(v) => setCfgInput({ ...cfgInput, crmKey: v })} />
                      </>
                    )}
                    {selectedPlatform === 'justdial' && (
                      <>
                        <FieldInput label="Justdial Account Key / Vendor ID" value={cfgInput.apiKey || currentInteg.configJson?.apiKey || ''} onChange={(v) => setCfgInput({ ...cfgInput, apiKey: v })} />
                        <FieldInput label="Webhook Secret (x-justdial-secret)" type="password" value={cfgInput.webhookSecret || ''} placeholder="Enter webhook secret" onChange={(v) => setCfgInput({ ...cfgInput, webhookSecret: v })} />
                      </>
                    )}
                    {selectedPlatform === 'whatsapp_cloud' && (
                      <>
                        <FieldInput label="Phone Number ID" value={cfgInput.phoneNumberId || currentInteg.configJson?.phoneNumberId || ''} onChange={(v) => setCfgInput({ ...cfgInput, phoneNumberId: v })} />
                        <FieldInput label="System User Access Token" type="password" value={cfgInput.accessToken || ''} placeholder="Enter Meta Cloud Token" onChange={(v) => setCfgInput({ ...cfgInput, accessToken: v })} />
                      </>
                    )}
                    {selectedPlatform === 'smtp_email' && (
                      <>
                        <FieldInput label="SMTP Host (e.g. smtp.gmail.com)" value={cfgInput.smtpHost || currentInteg.configJson?.smtpHost || ''} onChange={(v) => setCfgInput({ ...cfgInput, smtpHost: v })} />
                        <FieldInput label="SMTP Port (587 or 465)" value={cfgInput.smtpPort || currentInteg.configJson?.smtpPort || '587'} onChange={(v) => setCfgInput({ ...cfgInput, smtpPort: v })} />
                        <FieldInput label="SMTP Username" value={cfgInput.smtpUser || currentInteg.configJson?.smtpUser || ''} onChange={(v) => setCfgInput({ ...cfgInput, smtpUser: v })} />
                        <FieldInput label="SMTP Password / App Password" type="password" value={cfgInput.smtpPass || ''} placeholder={currentInteg.configJson?.smtpPass || 'Enter SMTP password'} onChange={(v) => setCfgInput({ ...cfgInput, smtpPass: v })} />
                        <FieldInput label="Sender From Email (Optional)" value={cfgInput.smtpFrom || currentInteg.configJson?.smtpFrom || ''} placeholder="billing@digitacetechsolutions.com" onChange={(v) => setCfgInput({ ...cfgInput, smtpFrom: v })} />
                      </>
                    )}
                    {selectedPlatform === 'razorpay' && (
                      <>
                        <FieldInput label="Razorpay Key ID (rzp_test_... / rzp_live_...)" value={cfgInput.keyId ?? currentInteg.configJson?.keyId ?? ''} placeholder="rzp_test_xxxxxxxxxxxxxx" onChange={(v) => setCfgInput({ ...cfgInput, keyId: v })} />
                        <FieldInput label="Razorpay Key Secret" type="password" value={cfgInput.keySecret || ''} placeholder={currentInteg.configJson?.keySecret || 'Enter Razorpay Key Secret'} onChange={(v) => setCfgInput({ ...cfgInput, keySecret: v })} />
                        <FieldInput label="Razorpay Webhook Secret" type="password" value={cfgInput.webhookSecret || ''} placeholder={currentInteg.configJson?.webhookSecret || 'Enter Webhook Secret'} onChange={(v) => setCfgInput({ ...cfgInput, webhookSecret: v })} />
                        <div>
                          <label className="block font-medium text-slate-700 mb-1">Gateway Mode</label>
                          <select
                            value={cfgInput.mode || currentInteg.configJson?.mode || 'test'}
                            onChange={(e) => setCfgInput({ ...cfgInput, mode: e.target.value })}
                            className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="test">Test / Sandbox</option>
                            <option value="live">Live Production</option>
                          </select>
                        </div>
                        <FieldInput label="Default Currency" value={cfgInput.currency ?? currentInteg.configJson?.currency ?? 'INR'} placeholder="INR" onChange={(v) => setCfgInput({ ...cfgInput, currency: v.toUpperCase() })} />
                      </>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg cursor-pointer"
                  >
                    Save Credentials
                  </button>
                </form>
              )}

              {/* Connected Accounts / Facebook Pages (Multi-Account) */}
              {['meta_ads', 'linkedin_ads', 'google_ads'].includes(selectedPlatform) && (
                <div className="pt-4 border-t border-slate-200 space-y-3 text-xs">
                  <h4 className="font-semibold text-slate-900">
                    Connected Pages & Ad Accounts ({currentAccounts.length})
                  </h4>
                  {currentAccounts.map((acc) => (
                    <div key={acc.id} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-slate-900">{acc.accountName}</p>
                        <p className="text-slate-500 font-mono text-[11px]">
                          {acc.pageId ? `Page ID: ${acc.pageId}` : ''} {acc.externalAccountId ? `· Ad Acct: ${acc.externalAccountId}` : ''} · Token: {acc.maskedToken || 'None'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveAccount(acc.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}

                  {hasPermission('integrations:manage') && (
                    <form onSubmit={handleAddAccount} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2">
                      <input
                        required
                        placeholder="Page / Account Name"
                        value={accForm.accountName}
                        onChange={(e) => setAccForm({ ...accForm, accountName: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <input
                        placeholder="Page ID (Meta)"
                        value={accForm.pageId}
                        onChange={(e) => setAccForm({ ...accForm, pageId: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <input
                        placeholder="Ad Account ID"
                        value={accForm.externalAccountId}
                        onChange={(e) => setAccForm({ ...accForm, externalAccountId: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-lg"
                      />
                      <div className="flex gap-2">
                        <input
                          type="password"
                          placeholder="Access Token"
                          value={accForm.accessToken}
                          onChange={(e) => setAccForm({ ...accForm, accessToken: e.target.value })}
                          className="flex-1 px-3 py-2 border border-slate-300 rounded-lg min-w-0"
                        />
                        <button type="submit" className="px-3 py-2 bg-[#FF4638] text-white rounded-lg font-medium shrink-0 cursor-pointer">
                          Add
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Integration & Webhook Troubleshooting Logs */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="font-display text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Code2 className="w-4 h-4 text-[#FF4638]" /> Integration Sync & Webhook Event Logs
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="pb-2 font-medium">Platform</th>
                    <th className="pb-2 font-medium">Direction / Event</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Records / Error</th>
                    <th className="pb-2 font-medium text-right">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {logs.slice(0, 10).map((log) => (
                    <tr key={`l-${log.id}`}>
                      <td className="py-2 font-medium text-slate-900">{log.platform}</td>
                      <td className="py-2 text-slate-600">{log.direction}</td>
                      <td className={`py-2 font-medium ${log.status === 'success' ? 'text-emerald-700' : 'text-red-600'}`}>
                        {log.status}
                      </td>
                      <td className="py-2 text-slate-600">
                        {log.errorMessage || `Processed: ${log.recordsProcessed}, Created: ${log.recordsCreated}`}
                      </td>
                      <td className="py-2 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {webhooks.slice(0, 8).map((wh) => (
                    <tr key={`w-${wh.id}`}>
                      <td className="py-2 font-medium text-slate-900">{wh.platform}</td>
                      <td className="py-2 text-slate-600">{wh.eventType}</td>
                      <td className={`py-2 font-medium ${wh.status === 'processed' ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {wh.status}
                      </td>
                      <td className="py-2 text-slate-600">{wh.errorMessage || `Event: ${wh.eventId}`}</td>
                      <td className="py-2 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                        {new Date(wh.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                  {logs.length === 0 && webhooks.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400">
                        No integration or webhook logs recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  type = 'text',
  placeholder = '',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="block font-medium text-slate-700 mb-1">{label}</label>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
      />
    </div>
  );
}
