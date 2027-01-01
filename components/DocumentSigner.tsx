import React, { useState, useRef, useEffect } from 'react';
import SignatureCanvas from 'react-signature-canvas';
import LZString from 'lz-string';
import { StorageService } from '../services/StorageService';

const DELIVERY_CHALLANS_STORAGE_KEY = 'bos_cloud_delivery_challans';

const extractTrimmedSignaturePng = (canvas: HTMLCanvasElement): string | null => {
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) return null;

    const { width, height } = canvas;
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;

    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const alpha = pixels[(y * width + x) * 4 + 3];
            if (alpha > 15) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }

    if (maxX < minX || maxY < minY) {
        return null;
    }

    const pad = 16;
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(width - sx, maxX - minX + 1 + pad * 2);
    const sh = Math.min(height - sy, maxY - minY + 1 + pad * 2);

    const trimmed = document.createElement('canvas');
    trimmed.width = Math.max(1, sw);
    trimmed.height = Math.max(1, sh);
    const trimCtx = trimmed.getContext('2d');
    if (!trimCtx) return canvas.toDataURL('image/png');

    trimCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return trimmed.toDataURL('image/png');
};

const encodeSignatureVector = (pad: any, cssWidth: number, cssHeight: number): string | null => {
    const rawData = pad.toData();
    if (!Array.isArray(rawData) || rawData.length === 0) return null;

    // signature_pad v2.x returns Point[][], while v4.x returns { points: Point[] }[]
    const vectorData = rawData
        .map((line: any) => {
            const pts = Array.isArray(line)
                ? line
                : line && Array.isArray(line.points)
                ? line.points
                : [];
            return pts
                .filter((_: any, i: number) => i % 2 === 0 || i === pts.length - 1)
                .map((p: any) => [Math.round(p.x), Math.round(p.y)]);
        })
        .filter((l: number[][]) => l.length > 0);

    if (vectorData.length === 0) return null;

    const payload = JSON.stringify({
        v: 1,
        w: Math.max(1, Math.round(cssWidth)),
        h: Math.max(1, Math.round(cssHeight)),
        l: vectorData
    });
    return LZString.compressToEncodedURIComponent(payload);
};

export const DocumentSigner: React.FC = () => {
    const [data, setData] = useState<any>(null);
    const [error, setError] = useState<string>('');
    const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
    const [isSubmitted, setIsSubmitted] = useState<boolean>(false);
    const [savedDirectly, setSavedDirectly] = useState<boolean>(false);
    const [signaturePreview, setSignaturePreview] = useState<string>('');
    const [returnUrl, setReturnUrl] = useState<string>('');
    const [copied, setCopied] = useState<boolean>(false);
    const sigCanvas = useRef<any>(null);
    const canvasContainerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        try {
            const urlParams = new URLSearchParams(window.location.search);
            const encoded = urlParams.get('data');
            if (encoded) {
                const decoded = LZString.decompressFromEncodedURIComponent(encoded);
                if (decoded) {
                    setData(JSON.parse(decoded));
                } else {
                    setError('Invalid or corrupted link.');
                }
            } else {
                setError('No document data found in the link.');
            }
        } catch (e) {
            setError('Failed to load document.');
        }
    }, []);

    // Keep the canvas backing resolution matched to its displayed box so ink aligns cleanly
    useEffect(() => {
        if (!data || isSubmitted) return;

        const resizeCanvas = () => {
            const container = canvasContainerRef.current;
            const pad = sigCanvas.current;
            if (!container || !pad) return;

            const canvas: HTMLCanvasElement = pad.getCanvas();
            const width = Math.max(260, Math.floor(container.clientWidth));
            const height = 192;

            if (canvas.dataset.sizedWidth === String(width)) return;

            const existing = !pad.isEmpty() ? canvas.toDataURL('image/png') : null;
            const dpr = Math.min(window.devicePixelRatio || 1, 2);

            canvas.width = Math.floor(width * dpr);
            canvas.height = Math.floor(height * dpr);
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
            canvas.dataset.sizedWidth = String(width);

            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            }

            if (existing) {
                pad.fromDataURL(existing, { width, height });
            }
        };

        resizeCanvas();
        window.addEventListener('resize', resizeCanvas);
        return () => window.removeEventListener('resize', resizeCanvas);
    }, [data, isSubmitted]);

    const clearSignature = () => {
        sigCanvas.current?.clear();
    };

    const handleSubmit = async () => {
        const pad = sigCanvas.current;
        if (!pad || pad.isEmpty()) {
            alert('Please provide your signature first.');
            return;
        }

        const canvas: HTMLCanvasElement = pad.getCanvas();
        const finalSignaturePng = extractTrimmedSignaturePng(canvas);
        if (!finalSignaturePng) {
            alert('Please draw your signature clearly inside the box before submitting.');
            return;
        }

        setIsSubmitting(true);
        setSignaturePreview(finalSignaturePng);

        try {
            // Try saving directly to storage (Supabase cloud and/or localStorage on this device)
            const challans = await StorageService.load(DELIVERY_CHALLANS_STORAGE_KEY, []);
            const exists = Array.isArray(challans) && challans.some((dc: any) => dc.id === data.id);

            if (exists) {
                const updatedChallans = challans.map((dc: any) =>
                    dc.id === data.id ? { ...dc, signatureUrl: finalSignaturePng } : dc
                );
                await StorageService.save(DELIVERY_CHALLANS_STORAGE_KEY, updatedChallans);
                setSavedDirectly(true);
                setIsSubmitted(true);
                return;
            }

            // Cross-device fallback when cloud storage is not configured on this device
            const cssWidth = canvas.clientWidth || canvas.width;
            const cssHeight = canvas.clientHeight || canvas.height;
            const compressedSig = encodeSignatureVector(pad, cssWidth, cssHeight);
            const builtReturnUrl = compressedSig
                ? `${window.location.origin}/?receive_signature=1&id=${encodeURIComponent(data.id)}&sig=${compressedSig}`
                : '';

            setReturnUrl(builtReturnUrl);
            setSavedDirectly(false);
            setIsSubmitted(true);
        } catch (err) {
            console.error('Failed to submit signature:', err);
            alert('Could not save your signature. Please try again.');
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleCopyLink = () => {
        if (!returnUrl) return;
        navigator.clipboard?.writeText(returnUrl).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }).catch(() => {});
    };

    const handleSendWhatsApp = () => {
        if (!returnUrl) return;
        const waUrl = `https://wa.me/?text=${encodeURIComponent(
            `I have signed Delivery Challan ${data.number}. Click the link to save the signature:\n\n${returnUrl}`
        )}`;
        window.open(waUrl, '_blank');
    };

    if (isSubmitted) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
                <div className="bg-white p-8 rounded-2xl shadow-xl text-center max-w-md w-full">
                    <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-5">
                        <svg className="w-8 h-8 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                    </div>
                    <h2 className="text-2xl font-bold text-gray-900 mb-2">Signature Submitted</h2>
                    <p className="text-gray-600 text-sm mb-5">
                        {savedDirectly
                            ? `Delivery Challan ${data.number} has been signed and saved.`
                            : `Your signature for Delivery Challan ${data.number} is ready. Cloud sync is not connected on this device, so please send the signed link back to the sender.`}
                    </p>

                    {signaturePreview && (
                        <div className="mb-6 p-4 bg-gray-50 border border-gray-200 rounded-xl">
                            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Captured Signature</p>
                            <div className="flex justify-center">
                                <img
                                    src={signaturePreview}
                                    alt="Your Signature"
                                    className="max-h-24 w-auto object-contain"
                                />
                            </div>
                        </div>
                    )}

                    {!savedDirectly && returnUrl && (
                        <div className="space-y-2.5 mb-3">
                            <button
                                type="button"
                                onClick={handleSendWhatsApp}
                                className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl transition"
                            >
                                Send Signed Link via WhatsApp
                            </button>
                            <button
                                type="button"
                                onClick={handleCopyLink}
                                className="w-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold py-3 rounded-xl transition"
                            >
                                {copied ? 'Link Copied!' : 'Copy Signed Link'}
                            </button>
                        </div>
                    )}

                    <button
                        type="button"
                        onClick={() => {
                            if (savedDirectly) {
                                window.location.href = window.location.origin;
                            } else {
                                window.close();
                            }
                        }}
                        className="w-full bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold py-3 rounded-xl transition"
                    >
                        {savedDirectly ? 'Done' : 'Close Window'}
                    </button>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
                <div className="bg-white p-6 rounded-xl shadow text-center max-w-sm w-full">
                    <div className="text-red-500 mb-4">
                        <svg className="w-12 h-12 mx-auto" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                    </div>
                    <h2 className="text-lg font-bold text-gray-800 mb-2">Oops!</h2>
                    <p className="text-gray-500">{error}</p>
                </div>
            </div>
        );
    }

    if (!data) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="w-8 h-8 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-gray-100 flex items-center justify-center p-4 md:p-8">
            <div className="bg-white max-w-2xl w-full rounded-2xl shadow-xl overflow-hidden">
                <div className="bg-indigo-600 p-6 text-white text-center">
                    <h1 className="text-2xl font-bold">Delivery Challan</h1>
                    <p className="opacity-80 mt-1">{data.number} • {data.date}</p>
                </div>

                <div className="p-6">
                    <div className="mb-6 pb-6 border-b border-gray-100">
                        <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-2">Received By</h3>
                        <p className="text-lg font-medium text-gray-800">{data.clientName}</p>
                    </div>

                    <div className="mb-8">
                        <h3 className="text-sm font-bold text-gray-400 uppercase tracking-wider mb-4">Items Included</h3>
                        <div className="space-y-3">
                            {(data.items || []).map((item: any, idx: number) => (
                                <div key={idx} className="flex justify-between items-start p-3 bg-gray-50 rounded-lg">
                                    <div>
                                        <p className="font-medium text-gray-800">{item.desc}</p>
                                        <p className="text-sm text-gray-500">
                                            Qty: {item.qty}
                                            {item.hsn ? ` • HSN/SAC: ${item.hsn}` : ''}
                                        </p>
                                    </div>
                                    {data.showAmountDetails && (
                                        <p className="font-bold text-gray-800">₹ {Number(item.amt || 0).toLocaleString('en-IN')}</p>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="mb-8 p-4 bg-yellow-50 rounded-lg border border-yellow-100">
                        <h3 className="text-sm font-bold text-yellow-800 mb-3">Please sign inside the box below</h3>
                        <div
                            ref={canvasContainerRef}
                            className="bg-white border-2 border-dashed border-gray-300 rounded-xl overflow-hidden relative"
                        >
                            <SignatureCanvas
                                ref={sigCanvas}
                                penColor="#111827"
                                minWidth={1.5}
                                maxWidth={3}
                                backgroundColor="rgba(0,0,0,0)"
                                canvasProps={{
                                    className: 'block w-full h-48 bg-white cursor-crosshair touch-none'
                                }}
                            />
                            <button
                                type="button"
                                onClick={clearSignature}
                                className="absolute top-2 right-2 text-xs bg-gray-100 hover:bg-gray-200 text-gray-600 px-3 py-1 rounded font-semibold"
                            >
                                Clear
                            </button>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={handleSubmit}
                        disabled={isSubmitting}
                        className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400 text-white font-bold py-4 rounded-xl shadow-lg shadow-indigo-200 transition text-lg flex items-center justify-center gap-2"
                    >
                        {isSubmitting ? (
                            <>
                                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                Submitting...
                            </>
                        ) : (
                            <>
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                Submit Signature
                            </>
                        )}
                    </button>
                    <p className="text-center text-xs text-gray-400 mt-4">
                        By submitting, you acknowledge receipt of the items listed above.
                    </p>
                </div>
            </div>
        </div>
    );
};
