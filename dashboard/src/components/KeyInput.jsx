import React, { useState, useEffect } from 'react';
import { Key, Eye, EyeOff, Check, Loader2 } from 'lucide-react';

export default function KeyInput({ onKeySet, savedKey, serverStatus = null }) {
    const [key, setKey] = useState(savedKey || '');
    const [isVisible, setIsVisible] = useState(false);
    const [saving, setSaving] = useState(false);
    const [savedFlash, setSavedFlash] = useState(false);
    const serverReady = !!serverStatus?.configured;
    const isReady = serverReady || !!savedKey;
    const [editing, setEditing] = useState(!isReady);

    useEffect(() => {
        if (savedKey) setKey(savedKey);
    }, [savedKey]);

    useEffect(() => {
        if (serverReady) setEditing(false);
    }, [serverReady]);

    const handleSave = async () => {
        const cleaned = key.trim();
        if (!cleaned) return;
        setSaving(true);
        try {
            await onKeySet(cleaned);
            setSavedFlash(true);
            setEditing(false);
            setTimeout(() => setSavedFlash(false), 2000);
        } finally {
            setSaving(false);
        }
    };

    const sourceLabel = serverStatus?.source === 'env'
        ? 'Loaded from .env on server'
        : serverStatus?.source === 'saved'
            ? 'Saved securely on server'
            : 'Saved locally';

    return (
        <div className="card p-4 sm:p-6 mb-8 animate-fade">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-paper3 rounded-input text-brass">
                        <Key size={18} />
                    </div>
                    <div>
                        <h2 className="font-display lowercase text-lg text-ink">Gemini API Key</h2>
                        {isReady && !editing && (
                            <p className="text-xs text-muted">
                                {sourceLabel}{serverStatus?.preview ? ` (${serverStatus.preview})` : ''} — won&apos;t ask again.
                            </p>
                        )}
                    </div>
                </div>
                {isReady && (
                    <div className="flex items-center gap-2">
                        <span className="badge-ok">
                            <Check size={12} /> {savedFlash ? 'Saved' : 'Connected'}
                        </span>
                        <button
                            type="button"
                            onClick={() => setEditing((v) => !v)}
                            className="btn-ghost py-1 px-2.5 text-xs"
                        >
                            {editing ? 'cancel' : 'change key'}
                        </button>
                    </div>
                )}
            </div>

            {(!isReady || editing) && (
                <>
                    <div className="flex flex-col sm:flex-row gap-3">
                        <div className="relative sm:flex-1">
                            <input
                                type={isVisible ? 'text' : 'password'}
                                value={key}
                                onChange={(e) => setKey(e.target.value)}
                                placeholder="AIzaSy..."
                                className="input-field pr-12 font-mono"
                            />
                            <button
                                type="button"
                                onClick={() => setIsVisible(!isVisible)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink transition-colors"
                            >
                                {isVisible ? <EyeOff size={18} /> : <Eye size={18} />}
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={!key.trim() || saving}
                            className="btn-primary flex items-center justify-center gap-1.5"
                        >
                            {saving && <Loader2 size={14} className="animate-spin" />}
                            Save Key
                        </button>
                    </div>
                    <p className="mt-3 text-xs text-muted">
                        Saved encrypted on your local server (<code>.config/</code>) so you only set it once.
                        <br />
                        <a
                            href="https://aistudio.google.com/app/apikey"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brass hover:underline mt-1 inline-block"
                        >
                            Get your free Gemini API Key here →
                        </a>
                    </p>
                </>
            )}
        </div>
    );
}
