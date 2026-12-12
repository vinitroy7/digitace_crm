import React, { useEffect, useState } from 'react';
import { BookOpen, Database, Key, Shield, UserPlus, Users, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import { BillingSettingsPanel } from './BillingSettingsPanel.tsx';

export function AdminView() {
  const { apiFetch, user, hasPermission } = useAuth();
  const isSuperAdmin = user?.roleSlug === 'super_admin';
  const [subTab, setSubTab] = useState<'employees' | 'assignment' | 'roles' | 'apikeys' | 'billing' | 'settings' | 'audit' | 'apidocs'>('employees');

  const [directory, setDirectory] = useState<any>({ employees: [], roles: [], departments: [], teams: [] });
  const [assignmentRules, setAssignmentRules] = useState<any[]>([]);
  const [roleMatrix, setRoleMatrix] = useState<any>({ roles: [], permissions: [], rolePermissions: [] });
  const [apiKeys, setApiKeys] = useState<any[]>([]);
  const [newRawKey, setNewRawKey] = useState('');
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [settingsData, setSettingsData] = useState<any>({ settings: [], customFields: [], leadSources: [], leadStatuses: [] });
  const [openApiDoc, setOpenApiDoc] = useState<any>(null);

  const [showAddEmp, setShowAddEmp] = useState(false);
  const [newKeyName, setNewKeyName] = useState('');
  const [newRule, setNewRule] = useState({ name: '', method: 'round_robin' });
  const [newCfLabel, setNewCfLabel] = useState('');
  const [qaStatus, setQaStatus] = useState('');
  const [empNotice, setEmpNotice] = useState('');

  const loadAll = async () => {
    const [dirRes, rulesRes] = await Promise.all([
      apiFetch('/api/users/directory'),
      apiFetch('/api/users/assignment-rules'),
    ]);
    if (dirRes.ok) setDirectory(await dirRes.json());
    if (rulesRes.ok) {
      const rj = await rulesRes.json();
      setAssignmentRules(rj.rules || []);
    }

    if (hasPermission('users:manage')) {
      const rmRes = await apiFetch('/api/users/roles/matrix');
      if (rmRes.ok) setRoleMatrix(await rmRes.json());
    }
    if (hasPermission('integrations:manage')) {
      const akRes = await apiFetch('/api/admin/api-keys');
      if (akRes.ok) {
        const ak = await akRes.json();
        setApiKeys(ak.apiKeys || []);
      }
    }
    if (hasPermission('settings:manage')) {
      const [stRes, alRes] = await Promise.all([
        apiFetch('/api/admin/settings'),
        apiFetch('/api/admin/audit-logs'),
      ]);
      if (stRes.ok) setSettingsData(await stRes.json());
      if (alRes.ok) {
        const al = await alRes.json();
        setAuditLogs(al.logs || []);
      }
    }
    const docRes = await apiFetch('/api/docs/openapi.json');
    if (docRes.ok) setOpenApiDoc(await docRes.json());
  };

  useEffect(() => {
    loadAll();
  }, []);

  const toggleEmployeeActive = async (emp: any) => {
    await apiFetch(`/api/users/${emp.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !emp.isActive }),
    });
    loadAll();
  };

  const handleActivateRule = async (ruleId: number) => {
    await apiFetch(`/api/users/assignment-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: true }),
    });
    loadAll();
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRule.name.trim()) return;
    await apiFetch('/api/users/assignment-rules', {
      method: 'POST',
      body: JSON.stringify({ ...newRule, isActive: true }),
    });
    setNewRule({ name: '', method: 'round_robin' });
    loadAll();
  };

  const handleCreateApiKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    const res = await apiFetch('/api/admin/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name: newKeyName }),
    });
    if (res.ok) {
      const j = await res.json();
      setNewRawKey(j.rawKey || '');
      setNewKeyName('');
      loadAll();
    }
  };

  const handleCreateCustomField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCfLabel.trim()) return;
    await apiFetch('/api/admin/custom-fields', {
      method: 'POST',
      body: JSON.stringify({ label: newCfLabel }),
    });
    setNewCfLabel('');
    loadAll();
  };

  const handleExportBackup = async () => {
    const res = await apiFetch('/api/admin/backup/export');
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `digitace_crm_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSeedQa = async () => {
    setQaStatus('Seeding isolated QA test records...');
    const res = await apiFetch('/api/admin/seed-qa-data', { method: 'POST' });
    const j = await res.json();
    if (res.ok) {
      setQaStatus(`QA dataset ready: ${j.usersCreated} test employees, ${j.leadsCreated} test leads created.`);
      loadAll();
    } else {
      setQaStatus(j.error || 'Failed to seed QA data.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Administration & Governance</h1>
        <p className="text-sm text-slate-500">
          Manage employees, RBAC permissions, lead routing rules, API keys, backups, and OpenAPI documentation
        </p>
      </div>

      <div className="flex flex-wrap gap-1 p-1 bg-slate-100 border border-slate-200 rounded-xl w-fit">
        {[
          { id: 'employees', label: 'Employees & Teams' },
          { id: 'assignment', label: 'Lead Distribution' },
          { id: 'roles', label: 'Roles & Permissions' },
          { id: 'apikeys', label: 'API Keys' },
          ...(hasPermission('settings:manage')
            ? [{ id: 'billing', label: 'Billing, Prefixes & Sign/Stamp' }]
            : []),
          { id: 'settings', label: 'Fields & Backups' },
          { id: 'audit', label: 'Audit Logs' },
          { id: 'apidocs', label: 'API Docs (OpenAPI)' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubTab(t.id as any)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              subTab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subTab === 'employees' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-[#FF4638]" /> Employee Directory & Credentials
              </h2>
              <p className="text-xs text-slate-500">
                Create individual credentials, set daily lead limits, weightages, and activate/deactivate access
              </p>
            </div>
            {isSuperAdmin ? (
              <button
                type="button"
                onClick={() => setShowAddEmp(true)}
                className="flex items-center gap-1.5 px-4 py-2 bg-[#FF4638] text-white text-xs font-medium rounded-lg cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> Add Employee
              </button>
            ) : (
              <span className="px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-[11px] font-medium text-slate-600">
                Only Super Admin can create new user accounts
              </span>
            )}
          </div>

          {empNotice && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 flex items-center justify-between gap-2">
              <span>{empNotice}</span>
              <button type="button" onClick={() => setEmpNotice('')} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2.5 font-medium">Employee</th>
                  <th className="pb-2.5 font-medium">Role</th>
                  <th className="pb-2.5 font-medium">Created By</th>
                  <th className="pb-2.5 font-medium text-right">Daily Limit</th>
                  <th className="pb-2.5 font-medium text-right">Weight</th>
                  <th className="pb-2.5 font-medium text-right">Monthly Target</th>
                  <th className="pb-2.5 font-medium">Status</th>
                  <th className="pb-2.5 font-medium text-right">Access Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(directory.employees || []).map((emp: any) => (
                  <tr key={emp.id} className="hover:bg-slate-50">
                    <td className="py-2.5">
                      <p className="font-semibold text-slate-900">{emp.fullName}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        {emp.employeeCode} · {emp.email}
                      </p>
                    </td>
                    <td className="py-2.5 font-medium text-slate-800">{emp.roleName}</td>
                    <td className="py-2.5 text-slate-600">
                      {emp.createdByName || (emp.roleSlug === 'super_admin' ? 'System Bootstrap' : '—')}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">{emp.dailyLeadLimit}</td>
                    <td className="py-2.5 text-right tabular-nums">{emp.weightage}</td>
                    <td className="py-2.5 text-right tabular-nums">₹{Number(emp.monthlyTarget || 0).toLocaleString('en-IN')}</td>
                    <td className={`py-2.5 font-medium ${emp.isActive ? 'text-emerald-700' : 'text-red-600'}`}>
                      {emp.isActive ? 'Active' : 'Deactivated'}
                    </td>
                    <td className="py-2.5 text-right">
                      {hasPermission('users:manage') &&
                        emp.id !== user?.id &&
                        (isSuperAdmin || emp.roleSlug !== 'super_admin') && (
                          <button
                            type="button"
                            onClick={() => toggleEmployeeActive(emp)}
                            className="px-3 py-1 border border-slate-300 rounded-md text-[11px] font-medium hover:bg-slate-100 cursor-pointer"
                          >
                            {emp.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'assignment' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5 text-xs">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Automated Lead Distribution Engine</h2>
            <p className="text-slate-500 mt-0.5">
              Only active employees within their daily lead cap receive automated leads. Simultaneous requests use PostgreSQL row locks.
            </p>
          </div>

          <div className="space-y-2.5">
            {assignmentRules.map((rule) => (
              <div
                key={rule.id}
                className={`p-4 border rounded-xl flex items-center justify-between ${
                  rule.isActive ? 'border-[#FF4638] bg-[#FF4638]/5' : 'border-slate-200'
                }`}
              >
                <div>
                  <p className="font-semibold text-slate-900 text-sm">{rule.name}</p>
                  <p className="text-slate-500 mt-0.5">
                    Method: <span className="font-mono text-slate-800">{rule.method}</span> · Priority: {rule.priority}
                  </p>
                </div>
                {rule.isActive ? (
                  <span className="font-semibold text-[#FF4638]">Active Distribution Policy</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleActivateRule(rule.id)}
                    className="px-3.5 py-1.5 bg-slate-900 text-white rounded-lg font-medium cursor-pointer"
                  >
                    Set Active
                  </button>
                )}
              </div>
            ))}
          </div>

          {hasPermission('settings:manage') && (
            <form onSubmit={handleCreateRule} className="pt-4 border-t border-slate-200 flex flex-wrap gap-3 items-end">
              <div className="flex-1 min-w-[200px]">
                <label className="block font-medium text-slate-700 mb-1">New Distribution Rule Name</label>
                <input
                  required
                  value={newRule.name}
                  onChange={(e) => setNewRule({ ...newRule, name: e.target.value })}
                  placeholder="e.g., Weighted Capacity Routing"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Method</label>
                <select
                  value={newRule.method}
                  onChange={(e) => setNewRule({ ...newRule, method: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="round_robin">Round Robin (Equal)</option>
                  <option value="weighted">Weighted (Capacity & Weightage)</option>
                  <option value="service">Service-Based Matching</option>
                  <option value="location">Location-Based (City/State)</option>
                  <option value="team">Team-Based Distribution</option>
                  <option value="manual">Manual Only</option>
                </select>
              </div>
              <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
                Add & Activate Rule
              </button>
            </form>
          )}
        </div>
      )}

      {subTab === 'roles' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#FF4638]" /> Enterprise Roles & Permissions Matrix
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2.5 font-medium">Permission</th>
                  {(roleMatrix.roles || []).map((r: any) => (
                    <th key={r.id} className="pb-2.5 font-medium text-center px-2">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(roleMatrix.permissions || []).map((p: any) => (
                  <tr key={p.id}>
                    <td className="py-2 font-medium text-slate-800">
                      {p.name} <span className="text-[11px] font-mono text-slate-400">({p.code})</span>
                    </td>
                    {(roleMatrix.roles || []).map((r: any) => {
                      const has = (roleMatrix.rolePermissions || []).some(
                        (rp: any) => rp.roleId === r.id && rp.permissionId === p.id
                      );
                      return (
                        <td key={r.id} className="py-2 text-center">
                          {has ? <span className="text-emerald-600 font-bold">✓</span> : <span className="text-slate-300">—</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'apikeys' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
          <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
            <Key className="w-4 h-4 text-[#FF4638]" /> Website Lead Capture API Keys
          </h2>
          {newRawKey && (
            <div className="p-4 bg-emerald-50 border border-emerald-300 rounded-xl space-y-1">
              <p className="font-semibold text-emerald-900">Copy Your New API Key (Shown Once Only)</p>
              <p className="font-mono text-emerald-900 break-all select-all">{newRawKey}</p>
            </div>
          )}
          <form onSubmit={handleCreateApiKey} className="flex gap-2">
            <input
              required
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              placeholder="Key name (e.g. Digitace Corporate Website)"
              className="flex-1 px-3 py-2 border border-slate-300 rounded-lg"
            />
            <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
              Generate Key
            </button>
          </form>
          <div className="space-y-2">
            {apiKeys.map((k) => (
              <div key={k.id} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900">{k.name}</p>
                  <p className="font-mono text-slate-500 text-[11px]">
                    {k.keyPrefix}•••••••• · Last used: {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}
                  </p>
                </div>
                <span className={`font-medium ${k.isActive ? 'text-emerald-700' : 'text-red-600'}`}>
                  {k.isActive ? 'Active' : 'Revoked'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {subTab === 'billing' && hasPermission('settings:manage') && (
        <BillingSettingsPanel />
      )}

      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900">Custom Lead Fields</h3>
            <form onSubmit={handleCreateCustomField} className="flex gap-2">
              <input
                value={newCfLabel}
                onChange={(e) => setNewCfLabel(e.target.value)}
                placeholder="New custom field label (e.g., GST Number)"
                className="flex-1 px-3 py-2 border border-slate-300 rounded-lg"
              />
              <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-medium cursor-pointer">
                Add Field
              </button>
            </form>
            <div className="space-y-2">
              {(settingsData.customFields || []).map((cf: any) => (
                <div key={cf.id} className="p-2.5 border border-slate-200 rounded-lg flex justify-between">
                  <span className="font-medium text-slate-800">{cf.label}</span>
                  <span className="font-mono text-slate-400">{cf.fieldKey}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
              <Database className="w-4 h-4 text-[#FF4638]" /> Database Backups & QA Test Dataset
            </h3>
            <p className="text-slate-500">
              Download a full JSON snapshot of leads, deals, follow-ups, and system settings, or populate isolated QA sample records for functional verification.
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleExportBackup}
                className="px-4 py-2 bg-slate-900 text-white font-medium rounded-lg cursor-pointer"
              >
                Download JSON Backup
              </button>
              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={handleSeedQa}
                  className="px-4 py-2 border border-slate-300 bg-white text-slate-800 font-medium rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Populate Isolated QA Test Data
                </button>
              )}
            </div>
            {qaStatus && <p className="text-emerald-700 font-medium">{qaStatus}</p>}
          </div>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h2 className="font-display text-base font-bold text-slate-900 mb-4">Security & Activity Audit Logs</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="pb-2 font-medium">Action</th>
                  <th className="pb-2 font-medium">Module</th>
                  <th className="pb-2 font-medium">Actor</th>
                  <th className="pb-2 font-medium text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((al) => (
                  <tr key={al.id}>
                    <td className="py-2 font-mono text-slate-900">{al.action}</td>
                    <td className="py-2 text-slate-600">{al.module}</td>
                    <td className="py-2 text-slate-700">{al.actor?.fullName || 'System'}</td>
                    <td className="py-2 text-right font-mono text-slate-400 tabular-nums">
                      {new Date(al.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'apidocs' && openApiDoc && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#FF4638]" /> {openApiDoc.info?.title}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">{openApiDoc.info?.description}</p>
            </div>
            <a
              href="/api/docs/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="px-3.5 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Raw OpenAPI JSON
            </a>
          </div>
          <div className="space-y-2 text-xs">
            {Object.entries(openApiDoc.paths || {}).map(([pathKey, methods]: [string, any]) =>
              Object.entries(methods).map(([method, spec]: [string, any]) => (
                <div key={`${method}-${pathKey}`} className="p-3 border border-slate-200 rounded-lg flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="px-2 py-0.5 font-mono font-semibold uppercase bg-slate-100 text-slate-800 rounded">
                      {method}
                    </span>
                    <span className="font-mono text-slate-900">/api{pathKey}</span>
                  </div>
                  <span className="text-slate-500 truncate">{spec.summary}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {showAddEmp && (
        <AddEmployeeModal
          roles={directory.roles || []}
          departments={directory.departments || []}
          teams={directory.teams || []}
          onClose={() => setShowAddEmp(false)}
          onCreated={(noticeMsg?: string) => {
            setShowAddEmp(false);
            if (noticeMsg) setEmpNotice(noticeMsg);
            loadAll();
          }}
        />
      )}
    </div>
  );
}

function AddEmployeeModal({
  roles,
  departments,
  teams,
  onClose,
  onCreated,
}: {
  roles: any[];
  departments: any[];
  teams: any[];
  onClose: () => void;
  onCreated: (noticeMsg?: string) => void;
}) {
  const { apiFetch } = useAuth();
  const [form, setForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    roleId: roles.find((r) => r.slug === 'sales_executive')?.id || roles[0]?.id || '',
    departmentId: '',
    teamId: '',
    dailyLeadLimit: '50',
    weightage: '10',
    monthlyTarget: '250000',
  });
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const res = await apiFetch('/api/users', {
      method: 'POST',
      body: JSON.stringify({
        ...form,
        roleId: Number(form.roleId),
        departmentId: form.departmentId ? Number(form.departmentId) : null,
        teamId: form.teamId ? Number(form.teamId) : null,
        dailyLeadLimit: Number(form.dailyLeadLimit),
        weightage: Number(form.weightage),
        monthlyTarget: Number(form.monthlyTarget),
      }),
    });
    const j = await res.json();
    if (!res.ok) {
      setError(j.error || 'Failed to create employee');
      return;
    }
    const we = j.welcomeEmail;
    const notice =
      we?.status === 'sent'
        ? `Employee ${form.fullName} created and welcome email sent to ${we.toEmail}.`
        : we?.status === 'failed'
        ? `Employee ${form.fullName} created, but welcome email failed: ${we.errorMessage || 'Check SMTP settings'}.`
        : we?.attempted
        ? `Employee ${form.fullName} created. Welcome email logged (configure SMTP under Email Messaging to deliver live emails).`
        : `Employee ${form.fullName} created.`;
    onCreated(notice);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-lg font-bold text-slate-900">Create Employee Account</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          {error && <div className="p-2.5 bg-red-50 text-red-700 rounded-lg">{error}</div>}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
              <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Corporate Email *</label>
              <input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Initial Password (min 8 chars) *</label>
              <input type="password" required minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Role *</label>
              <select value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Department</label>
              <select value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="">None</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Team</label>
              <select value={form.teamId} onChange={(e) => setForm({ ...form, teamId: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                <option value="">None</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Daily Lead Cap</label>
              <input type="number" value={form.dailyLeadLimit} onChange={(e) => setForm({ ...form, dailyLeadLimit: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Monthly Revenue Target (INR)</label>
              <input type="number" value={form.monthlyTarget} onChange={(e) => setForm({ ...form, monthlyTarget: e.target.value })} className="w-full px-3 py-2 border border-slate-300 rounded-lg" />
            </div>
          </div>
          <p className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
            Once created by Super Admin, a welcome email is sent automatically to this address and the employee can sign in with their password (plus email verification code when SMTP is active) or Google Workspace.
          </p>
          <div className="pt-2 flex justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-slate-300 rounded-lg cursor-pointer">
              Cancel
            </button>
            <button type="submit" className="px-4 py-2 bg-[#FF4638] text-white font-medium rounded-lg cursor-pointer">
              Create Employee
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
