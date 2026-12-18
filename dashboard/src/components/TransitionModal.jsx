import React, { useState, useEffect } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import { apiFetch, apiJson } from '../lib/api';
import { TRANSITION_OPTIONS, FADE_OPTIONS } from '../lib/transitions';
import Modal from './ui/Modal';

export default function TransitionModal({ isOpen, onClose, jobId, clipIndex, onApplied, onOpenClipEditor }) {
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [segments, setSegments] = useState([]);
    const [framing, setFraming] = useState('auto');
    const [hasCaptions, setHasCaptions] = useState(true);
    const [transition, setTransition] = useState('none');
    const [transitionDuration, setTransitionDuration] = useState(0.4);
    const [fadeIn, setFadeIn] = useState(0);
    const [fadeOut, setFadeOut] = useState(0);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setLoading(true);
        setError('');
        apiJson(`/api/clip/${jobId}/${clipIndex}/edl`)
            .then((data) => {
                if (cancelled) return;
                setSegments(data.segments || []);
                setFraming(data.framing || 'auto');
                setHasCaptions(data.has_captions !== false);
                setTransition(data.transition || 'none');
                setTransitionDuration(data.transition_duration ?? 0.4);
                setFadeIn(data.fade_in ?? 0);
                setFadeOut(data.fade_out ?? 0);
            })
            .catch((e) => {
                if (!cancelled) setError(e.detail || e.message || 'Could not load clip recipe');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [isOpen, jobId, clipIndex]);

    const handleApply = async () => {
        if (!segments.length) return;
        setSaving(true);
        setError('');
        try {
            const res = await apiFetch('/api/clip/rerender', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: jobId,
                    clip_index: clipIndex,
                    segments: segments.map((s) => ({ start: s.start, end: s.end })),
                    snap_to_words: false,
                    reapply_captions: hasCaptions,
                    framing,
                    transition,
                    transition_duration: transitionDuration,
                    fade_in: fadeIn,
                    fade_out: fadeOut,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || `Failed (HTTP ${res.status})`);
            onApplied?.(data);
            onClose();
        } catch (e) {
            setError(e.message || 'Failed to apply transitions');
        } finally {
            setSaving(false);
        }
    };

    const multi = segments.length > 1;

    return (
        <Modal
            isOpen={isOpen}
            onClose={onClose}
            eyebrow="EDITOR · TRANSITIONS"
            title="transitions"
            size="sm"
            footer={
                <div className="flex gap-2">
                    <button type="button" onClick={onClose} className="btn-ghost" disabled={saving}>
                        cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleApply}
                        disabled={loading || saving || !segments.length}
                        className="btn-primary flex-1 flex items-center justify-center gap-2"
                    >
                        {saving && <Loader2 size={15} className="animate-spin" />}
                        {saving ? 'rendering…' : 'apply transitions'}
                    </button>
                </div>
            }
        >
            {loading ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted">
                    <Loader2 size={15} className="animate-spin text-brass" /> loading clip…
                </div>
            ) : (
                <div className="space-y-5">
                    {error && (
                        <div className="px-3 py-2 rounded-input text-xs text-danger bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)] flex items-center gap-2">
                            <AlertCircle size={14} className="shrink-0" /> {error}
                        </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="eyebrow block mb-1.5">fade in (start)</label>
                            <select
                                value={fadeIn}
                                onChange={(e) => setFadeIn(parseFloat(e.target.value))}
                                className="input-field text-xs"
                            >
                                {FADE_OPTIONS.map((o) => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="eyebrow block mb-1.5">fade out (end)</label>
                            <select
                                value={fadeOut}
                                onChange={(e) => setFadeOut(parseFloat(e.target.value))}
                                className="input-field text-xs"
                            >
                                {FADE_OPTIONS.map((o) => (
                                    <option key={o.value} value={o.value}>{o.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="pt-3 border-t border-rule space-y-3">
                        <div className="flex items-center justify-between">
                            <label className="eyebrow">cut transition ({Math.max(0, segments.length - 1)} joins)</label>
                        </div>
                        <select
                            value={transition}
                            onChange={(e) => setTransition(e.target.value)}
                            disabled={!multi}
                            className="input-field text-xs disabled:opacity-45"
                        >
                            {TRANSITION_OPTIONS.map((t) => (
                                <option key={t.value} value={t.value}>{t.label}</option>
                            ))}
                        </select>
                        {!multi && (
                            <p className="text-[11px] text-muted leading-relaxed">
                                This clip is a single segment, so only fade in / fade out apply.{' '}
                                {onOpenClipEditor && (
                                    <button
                                        type="button"
                                        onClick={() => { onClose(); onOpenClipEditor(); }}
                                        className="text-brass underline"
                                    >
                                        Split or add segments in edit clip
                                    </button>
                                )}{' '}
                                to place crossfades, flashes, or wipes between cuts.
                            </p>
                        )}
                        {multi && transition !== 'none' && (
                            <div>
                                <div className="flex justify-between mb-1">
                                    <span className="readout">duration</span>
                                    <span className="readout">{transitionDuration.toFixed(1)}s</span>
                                </div>
                                <input
                                    type="range"
                                    min="0.2"
                                    max="1.2"
                                    step="0.1"
                                    value={transitionDuration}
                                    onChange={(e) => setTransitionDuration(parseFloat(e.target.value))}
                                    className="w-full accent-[var(--color-accent)]"
                                />
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Modal>
    );
}
