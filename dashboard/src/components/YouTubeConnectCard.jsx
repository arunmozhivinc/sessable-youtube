import React, { useState, useEffect, useRef } from 'react';
import { Youtube, Check, Copy, Loader2, ExternalLink, AlertCircle, ChevronDown, Unlink, Upload } from 'lucide-react';
import { apiFetch } from '../lib/api';

const PRIVACY_OPTIONS = [
    { value: 'private', label: 'Private (safest)' },
    { value: 'unlisted', label: 'Unlisted' },
    { value: 'public', label: 'Public' },
];

export default function YouTubeConnectCard({ status, onStatusChange, notice }) {
    const [clientId, setClientId] = useState('');
    const [clientSecret, setClientSecret] = useState('');
    const [saving, setSaving] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [disconnecting, setDisconnecting] = useState(false);
    const [copied, setCopied] = useState(false);
    const [showCreds, setShowCreds] = useState(!status?.configured);
    const [showGuide, setShowGuide] = useState(false);
    const [err, setErr] = useState('');
    const [savedMsg, setSavedMsg] = useState('');
    const jsonInputRef = useRef(null);

    useEffect(() => {
        if (status?.configured) setShowCreds(false);
    }, [status?.configured, status?.connected]);

    const redirectUri = status?.redirect_uri || 'http://localhost:8000/api/youtube/callback';

    const copyRedirect = () => {
        navigator.clipboard?.writeText(redirectUri).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        }).catch(() => {});
    };

    const saveConfig = async (overrides = {}) => {
        setSaving(true);
        setErr('');
        setSavedMsg('');
        try {
            const payload = { ...overrides };
            if (!('client_id' in payload) && clientId.trim()) payload.client_id = clientId.trim();
            if (!('client_secret' in payload) && clientSecret.trim()) payload.client_secret = clientSecret.trim();
            const res = await apiFetch('/api/youtube/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || `Save failed (HTTP ${res.status})`);
            onStatusChange?.(data);
            setClientId('');
            setClientSecret('');
            if (data.configured) setShowCreds(false);
            setSavedMsg('Saved');
            setTimeout(() => setSavedMsg(''), 2000);
            return data;
        } catch (e) {
            setErr(e.message || 'Failed to save YouTube settings');
            return null;
        } finally {
            setSaving(false);
        }
    };

    const handleJsonImport = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setErr('');
        try {
            const parsed = JSON.parse(await file.text());
            const block = parsed.web || parsed.installed || parsed;
            const cid = (block.client_id || '').trim();
            const sec = (block.client_secret || '').trim();
            if (!cid || !sec) {
                throw new Error('Could not find client_id and client_secret in that JSON file.');
            }
            await saveConfig({ client_id: cid, client_secret: sec });
        } catch (ex) {
            setErr(ex.message || 'Invalid Google OAuth JSON file.');
        }
    };

    const startConnect = async () => {
        setConnecting(true);
        setErr('');
        try {
            if (clientId.trim() || clientSecret.trim()) {
                const updated = await saveConfig();
                if (!updated) { setConnecting(false); return; }
            }
            const res = await apiFetch('/api/youtube/auth-url');
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.url) throw new Error(data.detail || 'Could not start YouTube sign-in');
            window.location.href = data.url;
        } catch (e) {
            setErr(e.message || 'Could not start YouTube sign-in');
            setConnecting(false);
        }
    };

    const handleDisconnect = async () => {
        setDisconnecting(true);
        setErr('');
        try {
            const res = await apiFetch('/api/youtube/disconnect', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clear_credentials: false }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || 'Disconnect failed');
            onStatusChange?.(data);
        } catch (e) {
            setErr(e.message || 'Disconnect failed');
        } finally {
            setDisconnecting(false);
        }
    };

    const handlePrivacyChange = (e) => {
        saveConfig({ default_privacy: e.target.value });
    };

    return (
        <div className="card p-4 sm:p-6 mt-8">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-input bg-paper3 flex items-center justify-center shrink-0">
                        <Youtube size={16} className="text-red-400" />
                    </div>
                    <div>
                        <h2 className="text-base font-medium text-ink lowercase">YouTube Account (Direct)</h2>
                        <p className="text-xs text-muted">
                            {status?.connected
                                ? 'Connected and remembered automatically — upload any clip with one click.'
                                : 'Connect once for single-click uploads straight to your channel — saved locally.'}
                        </p>
                    </div>
                </div>
                {status?.connected ? (
                    <span className="badge-ok"><Check size={12} /> Connected</span>
                ) : status?.configured ? (
                    <span className="badge-brass">Credentials saved · Sign in once</span>
                ) : (
                    <span className="readout">Not connected</span>
                )}
            </div>

            {notice && (
                <div className={`mb-4 px-3 py-2 rounded-input text-xs flex items-center gap-2 ${
                    notice.type === 'ok'
                        ? 'text-ok bg-[color-mix(in_oklab,var(--color-ok)_10%,transparent)]'
                        : 'text-danger bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)]'
                }`}>
                    {notice.type === 'ok' ? <Check size={14} /> : <AlertCircle size={14} />}
                    <span>{notice.text}</span>
                </div>
            )}

            {err && (
                <div className="mb-4 px-3 py-2 rounded-input text-xs text-danger bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)] flex items-center gap-2">
                    <AlertCircle size={14} className="shrink-0" />
                    <span>{err}</span>
                </div>
            )}

            {status?.connected && status.channel && (
                <div className="mb-4 p-3 rounded-input border border-ok/30 bg-[color-mix(in_oklab,var(--color-ok)_6%,transparent)] flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        {status.channel.thumbnail ? (
                            <img src={status.channel.thumbnail} alt="" className="w-9 h-9 rounded-full object-cover border border-rule" />
                        ) : (
                            <div className="w-9 h-9 rounded-full bg-paper3 flex items-center justify-center">
                                <Youtube size={16} className="text-red-400" />
                            </div>
                        )}
                        <div className="min-w-0">
                            <p className="text-sm font-medium text-ink truncate">{status.channel.title}</p>
                            {status.channel.customUrl && (
                                <p className="text-xs text-muted truncate">{status.channel.customUrl}</p>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleDisconnect}
                        disabled={disconnecting}
                        className="btn-ghost py-1.5 px-3 text-xs flex items-center gap-1.5"
                    >
                        {disconnecting ? <Loader2 size={13} className="animate-spin" /> : <Unlink size={13} />}
                        disconnect
                    </button>
                </div>
            )}

            {!status?.connected && status?.configured && (
                <div className="mb-4 p-3.5 rounded-input border border-rule bg-paper flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-xs text-ink font-medium">OAuth credentials saved ({status.client_id_preview})</p>
                        <p className="text-[11px] text-muted">Click once to authorize your YouTube channel; your session will auto-refresh automatically.</p>
                    </div>
                    <button
                        type="button"
                        onClick={startConnect}
                        disabled={connecting}
                        className="btn-primary py-2 px-4 text-xs flex items-center gap-1.5 shrink-0"
                    >
                        {connecting ? <Loader2 size={13} className="animate-spin" /> : <Youtube size={14} />}
                        connect youtube account
                    </button>
                </div>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-3 py-2 border-y border-rule">
                <div>
                    <p className="text-xs text-ink2">default privacy for 1-click upload</p>
                    <p className="text-[11px] text-muted">
                        Google locks uploads from unverified OAuth apps in Testing mode to Private until verified.
                    </p>
                </div>
                <select
                    value={status?.default_privacy || 'private'}
                    onChange={handlePrivacyChange}
                    disabled={saving}
                    className="input-field !w-auto text-xs py-1.5"
                    aria-label="Default YouTube upload privacy"
                >
                    {PRIVACY_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                </select>
            </div>

            {status?.configured && (
                <button
                    type="button"
                    onClick={() => setShowCreds((v) => !v)}
                    className="flex items-center gap-1.5 text-xs text-muted hover:text-ink2 lowercase"
                >
                    <ChevronDown size={14} className={`transition-transform ${showCreds ? 'rotate-180' : ''}`} />
                    {showCreds ? 'hide oauth credentials' : `change oauth credentials (${status.client_id_preview})`}
                </button>
            )}

            {showCreds && (
                <div className="space-y-3 mt-3 pt-3 border-t border-rule animate-fade">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="eyebrow">Google OAuth Client Credentials</label>
                        <div>
                            <input
                                ref={jsonInputRef}
                                type="file"
                                accept=".json,application/json"
                                onChange={handleJsonImport}
                                className="hidden"
                            />
                            <button
                                type="button"
                                onClick={() => jsonInputRef.current?.click()}
                                disabled={saving}
                                className="btn-ghost py-1 px-2.5 text-[11px] flex items-center gap-1"
                            >
                                <Upload size={12} /> import client_secret.json
                            </button>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                            type="text"
                            value={clientId}
                            onChange={(e) => setClientId(e.target.value)}
                            className="input-field text-xs"
                            placeholder={status?.has_client_id ? 'Leave blank to keep saved Client ID' : 'Client ID (…apps.googleusercontent.com)'}
                        />
                        <input
                            type="password"
                            value={clientSecret}
                            onChange={(e) => setClientSecret(e.target.value)}
                            className="input-field text-xs"
                            placeholder={status?.has_client_secret ? 'Leave blank to keep saved Client Secret' : 'Client Secret (GOCSPX-…)'}
                        />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => saveConfig()}
                            disabled={saving || (!clientId.trim() && !clientSecret.trim())}
                            className="btn-quiet py-2 px-4 text-xs flex items-center gap-1.5 disabled:opacity-45"
                        >
                            {saving ? <Loader2 size={13} className="animate-spin" /> : savedMsg ? <Check size={13} className="text-ok" /> : null}
                            {savedMsg || 'save credentials'}
                        </button>
                        <button
                            type="button"
                            onClick={startConnect}
                            disabled={connecting || (!status?.configured && (!clientId.trim() || !clientSecret.trim()))}
                            className="btn-primary py-2 px-4 text-xs flex items-center gap-1.5 disabled:opacity-45"
                        >
                            {connecting ? <Loader2 size={13} className="animate-spin" /> : <Youtube size={14} />}
                            {status?.connected ? 'reconnect youtube' : 'connect youtube account'}
                        </button>
                    </div>

                    <div className="pt-1">
                        <button
                            type="button"
                            onClick={() => setShowGuide((v) => !v)}
                            className="flex items-center gap-1.5 text-xs text-muted hover:text-ink2 lowercase"
                        >
                            <ChevronDown size={14} className={`transition-transform ${showGuide ? 'rotate-180' : ''}`} />
                            how to get free google oauth credentials
                        </button>
                        {showGuide && (
                            <div className="mt-2.5 p-3 rounded-input bg-paper border border-rule text-xs text-muted space-y-2 leading-relaxed">
                                <ol className="list-decimal list-inside space-y-1">
                                    <li>
                                        Open{' '}
                                        <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer" className="text-brass underline inline-flex items-center gap-0.5">
                                            Google Cloud Console <ExternalLink size={10} />
                                        </a>, select or create a project, and enable <strong className="text-ink2">YouTube Data API v3</strong>.
                                    </li>
                                    <li>In <strong className="text-ink2">Google Auth Platform → Audience</strong>, choose <strong className="text-ink2">External</strong> and add your Google email as a <strong className="text-ink2">Test user</strong>.</li>
                                    <li>In <strong className="text-ink2">Clients → Create Client</strong>, choose <strong className="text-ink2">Web application</strong> and add this exact Authorized redirect URI:</li>
                                </ol>
                                <div className="flex items-center gap-2 bg-paper2 border border-rule rounded-input px-2.5 py-1.5">
                                    <code className="text-[11px] text-ink2 break-all flex-1">{redirectUri}</code>
                                    <button type="button" onClick={copyRedirect} className="btn-ghost py-1 px-2 text-[11px] shrink-0 flex items-center gap-1">
                                        {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                                        {copied ? 'copied' : 'copy'}
                                    </button>
                                </div>
                                <p>4. Import the downloaded <code>client_secret.json</code> (or paste Client ID &amp; Secret) above and click <strong className="text-ink2">connect youtube account</strong>. Tokens stay encrypted locally in <code>.config/</code>.</p>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
