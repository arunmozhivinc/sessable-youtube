import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
    FolderOpen, Loader2, Youtube, Check, AlertCircle, RefreshCw,
    Scissors, Crosshair, Blend, Type, Wand2, Download, Trash2,
    ExternalLink, Search, CheckSquare, Square, Pencil, Film, RotateCcw, Maximize2,
} from 'lucide-react';
import { getApiUrl, withParam } from '../config';
import { apiFetch, apiJson } from '../lib/api';
import ClipEditor from './ClipEditor';
import ReframeEditor from './ReframeEditor';
import TransitionModal from './TransitionModal';
import SubtitleModal from './SubtitleModal';
import HookModal from './HookModal';

const PRIVACY_OPTIONS = [
    { value: 'private', label: 'Private' },
    { value: 'unlisted', label: 'Unlisted' },
    { value: 'public', label: 'Public' },
];

const fmtBytes = (bytes) => {
    if (!bytes) return '0 MB';
    if (bytes >= 1024 ** 3) return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
    return `${(bytes / (1024 ** 2)).toFixed(1)} MB`;
};

const fmtDur = (s) => {
    const secs = Math.max(0, Math.round(Number(s) || 0));
    const m = Math.floor(secs / 60);
    const r = secs % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
};

const fmtDate = (epochSec) => {
    if (!epochSec) return '';
    try {
        return new Date(epochSec * 1000).toLocaleString(undefined, {
            month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
        });
    } catch {
        return '';
    }
};

const stripBurns = (filename) => {
    let f = filename || '';
    let prev;
    do {
        prev = f;
        f = f.replace(/^subtitled_\d+_/, '').replace(/^hooked_\d+_/, '').replace(/^hook_/, '');
    } while (f !== prev);
    return f;
};

const clipKey = (jobId, clipIndex) => `${jobId}::${clipIndex}`;

export default function LocalLibraryTab({
    youtubeStatus,
    onOpenYouTubeSettings,
    onOpenProjectInStudio,
}) {
    const [library, setLibrary] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [filter, setFilter] = useState('all'); // 'all' | 'ready' | 'uploaded'
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(() => new Set());
    const [batchPrivacy, setBatchPrivacy] = useState(youtubeStatus?.default_privacy || 'private');

    // Per-clip live state
    const [uploadingKeys, setUploadingKeys] = useState(() => new Set());
    const [removingBlurKeys, setRemovingBlurKeys] = useState(() => new Set());
    const [clipErrors, setClipErrors] = useState({});
    const [batchProgress, setBatchProgress] = useState(null); // { current, total, ok, failed }
    const [cacheBust, setCacheBust] = useState({}); // key -> timestamp
    const [openingJob, setOpeningJob] = useState(null);

    // Inline title editing
    const [editingTitleKey, setEditingTitleKey] = useState(null);
    const [titleDraft, setTitleDraft] = useState('');

    // Active modals launched straight from any saved clip
    const [editorTarget, setEditorTarget] = useState(null); // { jobId, clipIndex, title }
    const [reframeTarget, setReframeTarget] = useState(null);
    const [transitionTarget, setTransitionTarget] = useState(null);
    const [subtitleTarget, setSubtitleTarget] = useState(null); // full clip object
    const [hookTarget, setHookTarget] = useState(null); // full clip object
    const [modalBusy, setModalBusy] = useState(false);

    useEffect(() => {
        if (youtubeStatus?.default_privacy) {
            setBatchPrivacy(youtubeStatus.default_privacy);
        }
    }, [youtubeStatus?.default_privacy]);

    const loadLibrary = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setLoading(true);
        setError('');
        try {
            const data = await apiJson('/api/library');
            setLibrary(data);
        } catch (e) {
            setError(e.detail || e.message || 'Could not load saved clips.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadLibrary();
    }, [loadLibrary]);

    // Flatten for selection helpers & filtered projects for display.
    const filteredProjects = useMemo(() => {
        const q = query.trim().toLowerCase();
        return (library?.projects || [])
            .map((proj) => {
                const clips = proj.clips.filter((c) => {
                    if (filter === 'uploaded' && c.status !== 'uploaded') return false;
                    if (filter === 'ready' && c.status === 'uploaded') return false;
                    if (q) {
                        const hay = `${proj.title} ${c.title} ${c.filename}`.toLowerCase();
                        if (!hay.includes(q)) return false;
                    }
                    return true;
                });
                return { ...proj, clips };
            })
            .filter((p) => p.clips.length > 0);
    }, [library, filter, query]);

    const visibleClips = useMemo(
        () => filteredProjects.flatMap((p) => p.clips),
        [filteredProjects],
    );

    const toggleSelect = (key) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const selectAllNotUploaded = () => {
        const next = new Set();
        for (const c of visibleClips) {
            if (c.status !== 'uploaded') next.add(clipKey(c.job_id, c.clip_index));
        }
        setSelected(next);
    };

    const clearSelection = () => setSelected(new Set());

    const uploadSingleClip = async (clip, privacyOverride) => {
        if (!youtubeStatus?.connected) {
            onOpenYouTubeSettings?.();
            return false;
        }
        const key = clipKey(clip.job_id, clip.clip_index);
        setUploadingKeys((prev) => new Set(prev).add(key));
        setClipErrors((prev) => {
            const n = { ...prev };
            delete n[key];
            return n;
        });
        try {
            const res = await apiFetch('/api/youtube/upload', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: clip.job_id,
                    clip_index: clip.clip_index,
                    title: clip.title,
                    description: clip.description,
                    privacy_status: privacyOverride || batchPrivacy || undefined,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || `Upload failed (HTTP ${res.status})`);
            await loadLibrary({ silent: true });
            setSelected((prev) => {
                if (!prev.has(key)) return prev;
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
            return true;
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [key]: e.message || 'Upload failed' }));
            return false;
        } finally {
            setUploadingKeys((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
        }
    };

    const handleBatchUpload = async () => {
        if (!youtubeStatus?.connected) {
            onOpenYouTubeSettings?.();
            return;
        }
        const byKey = new Map();
        for (const p of library?.projects || []) {
            for (const c of p.clips) byKey.set(clipKey(c.job_id, c.clip_index), c);
        }
        const targets = [...selected].map((k) => byKey.get(k)).filter(Boolean);
        if (!targets.length) return;

        let ok = 0;
        let failed = 0;
        setBatchProgress({ current: 0, total: targets.length, ok: 0, failed: 0 });
        for (let i = 0; i < targets.length; i += 1) {
            setBatchProgress({ current: i + 1, total: targets.length, ok, failed });
            const success = await uploadSingleClip(targets[i], batchPrivacy);
            if (success) ok += 1;
            else failed += 1;
        }
        setBatchProgress({ current: targets.length, total: targets.length, ok, failed, done: true });
        setTimeout(() => setBatchProgress(null), 5000);
    };

    const saveTitle = async (clip) => {
        const cleaned = titleDraft.trim();
        setEditingTitleKey(null);
        if (!cleaned || cleaned === clip.title) return;
        try {
            await apiJson(`/api/library/${clip.job_id}/${clip.clip_index}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: cleaned }),
            });
            await loadLibrary({ silent: true });
        } catch (e) {
            const key = clipKey(clip.job_id, clip.clip_index);
            setClipErrors((prev) => ({ ...prev, [key]: e.detail || e.message || 'Could not rename clip' }));
        }
    };

    const toggleManualStatus = async (clip) => {
        const nextStatus = clip.status === 'uploaded' ? 'ready' : 'uploaded';
        try {
            await apiJson(`/api/library/${clip.job_id}/${clip.clip_index}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ upload_status: nextStatus }),
            });
            await loadLibrary({ silent: true });
        } catch (e) {
            const key = clipKey(clip.job_id, clip.clip_index);
            setClipErrors((prev) => ({ ...prev, [key]: e.detail || e.message || 'Status update failed' }));
        }
    };

    const handleDeleteClip = async (clip) => {
        if (!window.confirm(`Delete "${clip.title}" from your local disk?`)) return;
        try {
            await apiJson(`/api/library/${clip.job_id}/${clip.clip_index}`, { method: 'DELETE' });
            setSelected((prev) => {
                const next = new Set(prev);
                next.delete(clipKey(clip.job_id, clip.clip_index));
                return next;
            });
            await loadLibrary({ silent: true });
        } catch (e) {
            setError(e.detail || e.message || 'Delete failed');
        }
    };

    const handleDeleteProject = async (proj) => {
        if (!window.confirm(`Delete project "${proj.title}" and all ${proj.clip_count} saved clip(s) from disk?`)) return;
        try {
            await apiJson(`/api/library/${proj.job_id}`, { method: 'DELETE' });
            await loadLibrary({ silent: true });
        } catch (e) {
            setError(e.detail || e.message || 'Delete project failed');
        }
    };

    const handleOpenProject = async (jobId) => {
        if (!onOpenProjectInStudio) return;
        setOpeningJob(jobId);
        try {
            await onOpenProjectInStudio(jobId);
        } catch (e) {
            setError(e.detail || e.message || 'Could not open project');
        } finally {
            setOpeningJob(null);
        }
    };

    const bumpAndReload = async (jobId, clipIndex) => {
        setCacheBust((prev) => ({ ...prev, [clipKey(jobId, clipIndex)]: Date.now() }));
        await loadLibrary({ silent: true });
    };

    const handleRemoveBlur = async (clip) => {
        const key = clipKey(clip.job_id, clip.clip_index);
        setRemovingBlurKeys((prev) => new Set(prev).add(key));
        setClipErrors((prev) => {
            const n = { ...prev };
            delete n[key];
            return n;
        });
        try {
            const segments = (clip.recipe?.segments && clip.recipe.segments.length > 0)
                ? clip.recipe.segments
                : [{ start: clip.start, end: clip.end }];
            const res = await apiFetch('/api/clip/rerender', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: clip.job_id,
                    clip_index: clip.clip_index,
                    segments,
                    snap_to_words: false,
                    reapply_captions: /(^|_)subtitled_/.test(clip.filename || ''),
                    framing: 'track',
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || `Remove blur failed (HTTP ${res.status})`);
            await bumpAndReload(clip.job_id, clip.clip_index);
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [key]: e.message || 'Could not remove blurred bars' }));
        } finally {
            setRemovingBlurKeys((prev) => {
                const next = new Set(prev);
                next.delete(key);
                return next;
            });
        }
    };

    const handleApplySubtitles = async (options) => {
        if (!subtitleTarget) return;
        setModalBusy(true);
        const target = subtitleTarget;
        try {
            const res = await apiFetch('/api/subtitle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: target.job_id,
                    clip_index: target.clip_index,
                    position: options.position,
                    font_size: options.fontSize,
                    font_name: options.fontName,
                    font_color: options.fontColor,
                    border_color: options.borderColor,
                    border_width: options.borderWidth,
                    bg_color: options.bgColor,
                    bg_opacity: options.bgOpacity,
                    style: options.style || 'karaoke',
                    highlight_color: options.highlightColor || '#FFE500',
                    effect: options.effect || 'none',
                    base_opacity: options.baseOpacity ?? 1.0,
                    uppercase: !!options.uppercase,
                    reveal: !!options.reveal,
                    shadow: options.shadow ?? 0,
                    max_chars: options.maxChars ?? null,
                    max_duration: options.maxDuration ?? null,
                    input_filename: target.filename,
                    words: options.captions
                        ? options.captions.map((c) => ({ text: c.text, startMs: c.startMs, endMs: c.endMs }))
                        : null,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || 'Subtitle render failed');
            setSubtitleTarget(null);
            await bumpAndReload(target.job_id, target.clip_index);
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [clipKey(target.job_id, target.clip_index)]: e.message || 'Subtitle failed' }));
        } finally {
            setModalBusy(false);
        }
    };

    const handleRemoveSubtitles = async () => {
        if (!subtitleTarget) return;
        setModalBusy(true);
        const target = subtitleTarget;
        try {
            const res = await apiFetch('/api/subtitle/remove', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ job_id: target.job_id, clip_index: target.clip_index }),
            });
            if (!res.ok) throw new Error('Could not remove captions');
            setSubtitleTarget(null);
            await bumpAndReload(target.job_id, target.clip_index);
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [clipKey(target.job_id, target.clip_index)]: e.message || 'Remove failed' }));
        } finally {
            setModalBusy(false);
        }
    };

    const handleApplyHook = async (options) => {
        if (!hookTarget) return;
        setModalBusy(true);
        const target = hookTarget;
        try {
            const res = await apiFetch('/api/hook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    job_id: target.job_id,
                    clip_index: target.clip_index,
                    text: options.text,
                    position: options.position,
                    size: options.size,
                    style: options.style,
                    font: options.font,
                    input_filename: target.filename,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.detail || 'Hook render failed');
            setHookTarget(null);
            await bumpAndReload(target.job_id, target.clip_index);
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [clipKey(target.job_id, target.clip_index)]: e.message || 'Hook failed' }));
        } finally {
            setModalBusy(false);
        }
    };

    const handleRemoveHook = async () => {
        if (!hookTarget) return;
        setModalBusy(true);
        const target = hookTarget;
        try {
            const res = await apiFetch('/api/hook/remove', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ job_id: target.job_id, clip_index: target.clip_index }),
            });
            if (!res.ok) throw new Error('Could not remove hook');
            setHookTarget(null);
            await bumpAndReload(target.job_id, target.clip_index);
        } catch (e) {
            setClipErrors((prev) => ({ ...prev, [clipKey(target.job_id, target.clip_index)]: e.message || 'Remove hook failed' }));
        } finally {
            setModalBusy(false);
        }
    };

    if (loading && !library) {
        return (
            <div className="h-full flex items-center justify-center">
                <Loader2 size={24} className="animate-spin text-brass" />
            </div>
        );
    }

    const totalClips = library?.total_clips || 0;
    const uploadedCount = library?.uploaded_clips || 0;
    const readyCount = library?.not_uploaded_clips || 0;

    return (
        <div className="h-full overflow-y-auto custom-scrollbar p-4 sm:p-6 md:p-8 animate-fade">
            <div className="max-w-6xl mx-auto space-y-6 pb-20">
                {/* Header */}
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <p className="eyebrow mb-1.5">02 · LOCAL LIBRARY</p>
                        <h1 className="font-display lowercase text-2xl sm:text-3xl text-ink">saved clips</h1>
                        <p className="text-xs text-muted mt-1">
                            Saved permanently in <code className="text-ink2">output/</code> on your computer. Select any clip to edit, refine, or upload to YouTube whenever you&apos;re ready.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => loadLibrary()}
                        disabled={loading}
                        className="btn-ghost py-2 px-3 text-xs flex items-center gap-1.5"
                    >
                        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                        refresh
                    </button>
                </div>

                {/* Summary stats + filter tabs + search */}
                <div className="card p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {[
                            { id: 'all', label: `all (${totalClips})` },
                            { id: 'ready', label: `not uploaded (${readyCount})` },
                            { id: 'uploaded', label: `uploaded (${uploadedCount})` },
                        ].map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setFilter(tab.id)}
                                className={`px-3 py-1.5 rounded-input text-xs lowercase border transition-colors ${
                                    filter === tab.id
                                        ? 'border-[color:var(--color-accent)] bg-[color-mix(in_oklab,var(--color-accent)_14%,transparent)] text-ink'
                                        : 'border-rule text-muted hover:text-ink2'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
                        <div className="relative min-w-[200px] flex-1 sm:flex-initial">
                            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                            <input
                                type="text"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                placeholder="search clips or projects…"
                                className="input-field !py-1.5 !pl-8 text-xs"
                            />
                        </div>
                        {readyCount > 0 && (
                            <button
                                type="button"
                                onClick={selectAllNotUploaded}
                                className="btn-ghost py-1.5 px-3 text-xs whitespace-nowrap"
                            >
                                select all not uploaded
                            </button>
                        )}
                    </div>
                </div>

                {/* Sticky batch upload bar when clips are selected */}
                {selected.size > 0 && (
                    <div className="sticky top-2 z-20 card p-3.5 border-[color:var(--color-accent)] bg-paper2/95 backdrop-blur flex flex-wrap items-center justify-between gap-3 shadow-lg">
                        <div className="flex items-center gap-3">
                            <span className="badge-brass">{selected.size} selected</span>
                            <button type="button" onClick={clearSelection} className="text-xs text-muted hover:text-ink underline lowercase">
                                clear
                            </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            {youtubeStatus?.connected ? (
                                <>
                                    <select
                                        value={batchPrivacy}
                                        onChange={(e) => setBatchPrivacy(e.target.value)}
                                        disabled={!!batchProgress && !batchProgress.done}
                                        className="input-field !w-auto text-xs py-1.5"
                                        aria-label="Upload privacy"
                                    >
                                        {PRIVACY_OPTIONS.map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                        ))}
                                    </select>
                                    <button
                                        type="button"
                                        onClick={handleBatchUpload}
                                        disabled={!!batchProgress && !batchProgress.done}
                                        className="btn-primary py-2 px-4 text-xs flex items-center gap-1.5"
                                    >
                                        {batchProgress && !batchProgress.done ? (
                                            <><Loader2 size={14} className="animate-spin" /> uploading {batchProgress.current}/{batchProgress.total}…</>
                                        ) : (
                                            <><Youtube size={14} /> upload {selected.size} to youtube</>
                                        )}
                                    </button>
                                </>
                            ) : (
                                <button
                                    type="button"
                                    onClick={onOpenYouTubeSettings}
                                    className="btn-primary py-2 px-4 text-xs flex items-center gap-1.5"
                                >
                                    <Youtube size={14} /> connect youtube in settings
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {batchProgress?.done && (
                    <div className="px-3.5 py-2.5 rounded-input text-xs border border-rule bg-paper2 flex items-center justify-between">
                        <span className="text-ink2">
                            Batch upload finished: <strong className="text-ok">{batchProgress.ok} uploaded</strong>
                            {batchProgress.failed > 0 && <>, <strong className="text-danger">{batchProgress.failed} failed</strong></>}.
                        </span>
                    </div>
                )}

                {error && (
                    <div className="px-3.5 py-2.5 rounded-input text-xs text-danger bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)] flex items-center gap-2">
                        <AlertCircle size={14} /> {error}
                    </div>
                )}

                {!loading && totalClips === 0 && (
                    <div className="card py-16 text-center space-y-3">
                        <Film size={36} className="mx-auto text-muted" />
                        <p className="text-sm text-ink2 lowercase">no saved clips yet</p>
                        <p className="text-xs text-muted max-w-md mx-auto">
                            Generate clips in Clip Generator and they will stay saved here automatically — never auto-deleted.
                        </p>
                    </div>
                )}

                {!loading && totalClips > 0 && filteredProjects.length === 0 && (
                    <div className="card py-12 text-center text-xs text-muted lowercase">
                        no saved clips match this filter.
                    </div>
                )}

                {/* Projects */}
                <div className="space-y-8">
                    {filteredProjects.map((proj) => (
                        <section key={proj.job_id} className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-rule">
                                <div className="min-w-0">
                                    <h2 className="text-sm font-medium text-ink truncate" title={proj.title}>
                                        {proj.title}
                                    </h2>
                                    <p className="readout mt-0.5">
                                        {fmtDate(proj.updated_at)} · {proj.clip_count} clip{proj.clip_count === 1 ? '' : 's'}
                                        {' · '}{proj.uploaded_count} uploaded · {proj.not_uploaded_count} pending
                                        {' · '}{fmtBytes(proj.total_size_bytes)}
                                    </p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => handleOpenProject(proj.job_id)}
                                        disabled={openingJob === proj.job_id}
                                        className="btn-ghost py-1.5 px-3 text-xs flex items-center gap-1.5"
                                    >
                                        {openingJob === proj.job_id
                                            ? <Loader2 size={13} className="animate-spin" />
                                            : <FolderOpen size={13} />}
                                        open in studio
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => handleDeleteProject(proj)}
                                        className="btn-ghost py-1.5 px-2.5 text-xs text-muted hover:text-danger"
                                        title="Delete entire project from disk"
                                    >
                                        <Trash2 size={13} />
                                    </button>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                {proj.clips.map((clip) => {
                                    const key = clipKey(clip.job_id, clip.clip_index);
                                    const isSelected = selected.has(key);
                                    const isUploaded = clip.status === 'uploaded';
                                    const isUploading = uploadingKeys.has(key);
                                    const isRemovingBlur = removingBlurKeys.has(key);
                                    const yt = clip.youtube_upload;
                                    const bust = cacheBust[key];
                                    const videoSrc = bust
                                        ? withParam(getApiUrl(clip.video_url), 't', bust)
                                        : getApiUrl(clip.video_url);
                                    const clipErr = clipErrors[key];

                                    return (
                                        <div
                                            key={key}
                                            className={`card overflow-hidden flex flex-col sm:flex-row transition-colors ${
                                                isSelected
                                                    ? '!border-[color:var(--color-accent)]'
                                                    : isUploaded
                                                        ? '!border-ok/40 bg-[color-mix(in_oklab,var(--color-ok)_4%,var(--color-paper-2))]'
                                                        : ''
                                            }`}
                                        >
                                            {/* Left: Video preview + selection checkbox */}
                                            <div className="relative sm:w-[190px] shrink-0 bg-black aspect-[9/16] sm:aspect-auto sm:min-h-[300px] flex items-center justify-center">
                                                <video
                                                    key={videoSrc}
                                                    src={videoSrc}
                                                    controls
                                                    preload="metadata"
                                                    playsInline
                                                    className="w-full h-full object-contain max-h-[360px]"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => toggleSelect(key)}
                                                    className="absolute top-2.5 left-2.5 p-1.5 rounded-input bg-black/75 text-ink hover:bg-black transition-colors"
                                                    title={isSelected ? 'Deselect clip' : 'Select clip for batch upload'}
                                                >
                                                    {isSelected
                                                        ? <CheckSquare size={15} className="text-brass" />
                                                        : <Square size={15} className="text-muted" />}
                                                </button>
                                                <span className="absolute top-2.5 right-2.5 bg-black/75 text-ink font-mono text-[10px] px-2 py-0.5 rounded-full">
                                                    Clip {clip.clip_index + 1} · {fmtDur(clip.duration)}
                                                </span>
                                            </div>

                                            {/* Right: Status, metadata, edit & upload actions */}
                                            <div className="flex-1 p-4 flex flex-col min-w-0">
                                                {/* Distinct upload status bar */}
                                                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        {isUploaded ? (
                                                            <span className="badge-ok">
                                                                <Check size={11} />
                                                                uploaded{yt?.privacy_status ? ` · ${yt.privacy_status}` : ''}
                                                            </span>
                                                        ) : (
                                                            <span className="badge-warn">
                                                                not uploaded
                                                            </span>
                                                        )}
                                                        {clip.edited_after_upload && (
                                                            <span className="badge-brass" title="This clip was edited after it was uploaded">
                                                                edited since upload
                                                            </span>
                                                        )}
                                                        {clip.has_blur_bars && (
                                                            <span
                                                                className="text-[10px] font-mono px-2 py-0.5 rounded-full border border-rule2 text-muted"
                                                                title="Some shots in this clip use blurred top/bottom letterbox bars"
                                                            >
                                                                blur bars
                                                            </span>
                                                        )}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleManualStatus(clip)}
                                                        className="text-[11px] text-muted hover:text-ink2 underline lowercase flex items-center gap-1"
                                                        title={isUploaded ? 'Reset status back to Not uploaded' : 'Manually mark as uploaded'}
                                                    >
                                                        {isUploaded ? <><RotateCcw size={10} /> reset status</> : 'mark uploaded'}
                                                    </button>
                                                </div>

                                                {/* Editable title */}
                                                <div className="mb-2">
                                                    {editingTitleKey === key ? (
                                                        <div className="flex gap-1.5">
                                                            <input
                                                                type="text"
                                                                value={titleDraft}
                                                                onChange={(e) => setTitleDraft(e.target.value)}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') saveTitle(clip);
                                                                    if (e.key === 'Escape') setEditingTitleKey(null);
                                                                }}
                                                                autoFocus
                                                                className="input-field !py-1 text-xs flex-1"
                                                            />
                                                            <button type="button" onClick={() => saveTitle(clip)} className="btn-primary py-1 px-2.5 text-xs">
                                                                save
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <div className="flex items-start justify-between gap-2">
                                                            <h3 className="text-sm font-medium text-ink leading-snug line-clamp-2 break-words" title={clip.title}>
                                                                {clip.title}
                                                            </h3>
                                                            <button
                                                                type="button"
                                                                onClick={() => { setEditingTitleKey(key); setTitleDraft(clip.title); }}
                                                                className="p-1 text-muted hover:text-ink shrink-0"
                                                                title="Edit YouTube title"
                                                            >
                                                                <Pencil size={12} />
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Local file details */}
                                                <p className="text-[11px] font-mono text-muted truncate mb-2" title={clip.local_path}>
                                                    {clip.local_path} · {fmtBytes(clip.file_size_bytes)}
                                                </p>

                                                {/* YouTube uploaded links */}
                                                {yt?.url && (
                                                    <div className="mb-2.5 px-2.5 py-1.5 rounded-input bg-[color-mix(in_oklab,var(--color-ok)_10%,transparent)] text-[11px] text-ok flex flex-wrap items-center justify-between gap-2">
                                                        <span>{yt.uploaded_at ? `Uploaded ${fmtDate(yt.uploaded_at)}` : 'On YouTube'}</span>
                                                        <div className="flex items-center gap-2.5">
                                                            {yt.studio_url && (
                                                                <a href={yt.studio_url} target="_blank" rel="noopener noreferrer" className="underline inline-flex items-center gap-0.5 hover:opacity-80">
                                                                    Studio <ExternalLink size={10} />
                                                                </a>
                                                            )}
                                                            <a href={yt.url} target="_blank" rel="noopener noreferrer" className="underline inline-flex items-center gap-0.5 hover:opacity-80">
                                                                Watch <ExternalLink size={10} />
                                                            </a>
                                                        </div>
                                                    </div>
                                                )}

                                                {clipErr && (
                                                    <div className="mb-2.5 px-2.5 py-1.5 rounded-input text-[11px] text-danger bg-[color-mix(in_oklab,var(--color-danger)_10%,transparent)] flex items-center gap-1.5">
                                                        <AlertCircle size={12} className="shrink-0" />
                                                        <span className="break-words">{clipErr}</span>
                                                    </div>
                                                )}

                                                {/* Action grid */}
                                                <div className="grid grid-cols-3 gap-1.5 mt-auto pt-3 border-t border-rule">
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditorTarget({ jobId: clip.job_id, clipIndex: clip.clip_index, title: clip.title })}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Scissors size={13} /> edit clip
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setReframeTarget({ jobId: clip.job_id, clipIndex: clip.clip_index, title: clip.title })}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Crosshair size={13} /> reframe
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setTransitionTarget({ jobId: clip.job_id, clipIndex: clip.clip_index })}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Blend size={13} /> transitions
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setSubtitleTarget(clip)}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Type size={13} /> subtitles
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setHookTarget(clip)}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Wand2 size={13} /> hook
                                                    </button>
                                                    <a
                                                        href={videoSrc}
                                                        download={clip.filename}
                                                        className="btn-quiet py-1.5 px-2 text-[11px] flex items-center justify-center gap-1"
                                                    >
                                                        <Download size={13} /> download
                                                    </a>
                                                    {clip.has_blur_bars && clip.source_available && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveBlur(clip)}
                                                            disabled={isRemovingBlur}
                                                            className="col-span-3 py-1.5 px-2.5 rounded-input text-[11px] lowercase flex items-center justify-center gap-1.5 border border-[color:var(--color-accent)]/40 bg-[color-mix(in_oklab,var(--color-accent)_10%,transparent)] text-ink hover:brightness-110 transition-colors disabled:opacity-50"
                                                            title="Re-frame wide shots from the source video to fill the full frame without blurred bars"
                                                        >
                                                            {isRemovingBlur
                                                                ? <><Loader2 size={12} className="animate-spin" /> removing blurred bars…</>
                                                                : <><Maximize2 size={12} className="text-brass" /> remove blurred top/bottom bars</>}
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => uploadSingleClip(clip)}
                                                        disabled={isUploading}
                                                        className={`col-span-2 py-2 px-2.5 rounded-input text-xs lowercase flex items-center justify-center gap-1.5 border transition-colors disabled:opacity-45 ${
                                                            isUploaded
                                                                ? 'border-ok/40 bg-[color-mix(in_oklab,var(--color-ok)_12%,transparent)] text-ok hover:brightness-110'
                                                                : 'border-red-500/40 bg-red-500/15 hover:bg-red-500/25 text-red-200'
                                                        }`}
                                                    >
                                                        {isUploading ? (
                                                            <><Loader2 size={13} className="animate-spin" /> uploading…</>
                                                        ) : !youtubeStatus?.connected ? (
                                                            <><Youtube size={14} className="text-red-400" /> connect youtube</>
                                                        ) : isUploaded ? (
                                                            <><Youtube size={14} /> {clip.edited_after_upload ? 're-upload edited clip' : 'upload again'}</>
                                                        ) : (
                                                            <><Youtube size={14} className="text-red-400" /> upload to youtube</>
                                                        )}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteClip(clip)}
                                                        className="btn-ghost py-2 px-2 text-xs text-muted hover:text-danger flex items-center justify-center"
                                                        title="Delete this clip from local disk"
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </div>
            </div>

            {/* Modals wired directly to the saved clip */}
            {editorTarget && (
                <ClipEditor
                    jobId={editorTarget.jobId}
                    clipIndex={editorTarget.clipIndex}
                    clipTitle={editorTarget.title}
                    onClose={() => setEditorTarget(null)}
                    onRerendered={() => bumpAndReload(editorTarget.jobId, editorTarget.clipIndex)}
                />
            )}
            {reframeTarget && (
                <ReframeEditor
                    jobId={reframeTarget.jobId}
                    clipIndex={reframeTarget.clipIndex}
                    clipTitle={reframeTarget.title}
                    onClose={() => setReframeTarget(null)}
                    onReframed={() => bumpAndReload(reframeTarget.jobId, reframeTarget.clipIndex)}
                />
            )}
            {transitionTarget && (
                <TransitionModal
                    isOpen
                    onClose={() => setTransitionTarget(null)}
                    jobId={transitionTarget.jobId}
                    clipIndex={transitionTarget.clipIndex}
                    onOpenClipEditor={() => setEditorTarget({ jobId: transitionTarget.jobId, clipIndex: transitionTarget.clipIndex, title: '' })}
                    onApplied={() => bumpAndReload(transitionTarget.jobId, transitionTarget.clipIndex)}
                />
            )}
            {subtitleTarget && (
                <SubtitleModal
                    isOpen
                    onClose={() => setSubtitleTarget(null)}
                    onGenerate={handleApplySubtitles}
                    onRemove={handleRemoveSubtitles}
                    isProcessing={modalBusy}
                    videoUrl={getApiUrl(subtitleTarget.video_url.replace(/[^/]+$/, () => encodeURIComponent(stripBurns(subtitleTarget.filename))))}
                    jobId={subtitleTarget.job_id}
                    clipIndex={subtitleTarget.clip_index}
                    initialStyle={subtitleTarget.caption_style || null}
                />
            )}
            {hookTarget && (
                <HookModal
                    isOpen
                    onClose={() => setHookTarget(null)}
                    onGenerate={handleApplyHook}
                    onRemove={hookTarget.auto_hook?.text ? handleRemoveHook : null}
                    isProcessing={modalBusy}
                    videoUrl={getApiUrl(hookTarget.video_url.replace(/[^/]+$/, () => encodeURIComponent(stripBurns(hookTarget.filename))))}
                    initialText={hookTarget.viral_hook_text || hookTarget.auto_hook?.text || ''}
                    durationInSeconds={hookTarget.duration || 30}
                    hasCaptions={/(^|_)subtitled_/.test(hookTarget.filename || '')}
                    serverRender
                    burnedHook={hookTarget.auto_hook?.text || null}
                />
            )}
        </div>
    );
}
