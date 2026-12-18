// Shared transition & intro/outro fade presets. Must mirror recut.TRANSITIONS.
export const TRANSITION_OPTIONS = [
    { value: 'none', label: 'None (hard cut)' },
    { value: 'fade', label: 'Crossfade' },
    { value: 'fadeblack', label: 'Dip to black' },
    { value: 'fadewhite', label: 'Flash white' },
    { value: 'dissolve', label: 'Dissolve' },
    { value: 'smoothleft', label: 'Smooth left' },
    { value: 'smoothright', label: 'Smooth right' },
    { value: 'wipeleft', label: 'Wipe left' },
    { value: 'wiperight', label: 'Wipe right' },
    { value: 'zoomin', label: 'Zoom in' },
    { value: 'hblur', label: 'Blur' },
];

export const FADE_OPTIONS = [
    { value: 0, label: 'Off' },
    { value: 0.3, label: '0.3s' },
    { value: 0.5, label: '0.5s' },
    { value: 1.0, label: '1.0s' },
    { value: 1.5, label: '1.5s' },
];

export function effectiveTotalDuration(segments, transition = 'none', transitionDuration = 0.4) {
    if (!Array.isArray(segments) || segments.length === 0) return 0;
    const durs = segments.map((s) => Math.max(0, Number(s.end) - Number(s.start)));
    let total = durs.reduce((a, b) => a + b, 0);
    if (transition && transition !== 'none' && durs.length > 1 && transitionDuration > 0) {
        for (let i = 0; i < durs.length - 1; i += 1) {
            total -= Math.min(transitionDuration, Math.min(durs[i], durs[i + 1]) * 0.4);
        }
    }
    return Math.max(0, total);
}
