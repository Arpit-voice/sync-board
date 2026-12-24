"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";
import { ArrowUpRight, Circle, Diamond, Eraser, Hand, Menu, Minus, MousePointer2, Pencil, RectangleHorizontal, Redo2, Settings2, Share2, Type, Undo2 } from "lucide-react";

type Tool = "select" | "rectangle" | "ellipse" | "diamond" | "line" | "arrow" | "pen" | "pan" | "text" | "eraser";
type Point = { x: number; y: number };
type Shape = { id: string; type: Exclude<Tool, "pan" | "select" | "eraser">; color: string; fill?: string; strokeWidth?: number; points?: Point[]; x?: number; y?: number; w?: number; h?: number; text?: string; fontSize?: number };
const toolInfo = { select: [MousePointer2, "Select (V)"], rectangle: [RectangleHorizontal, "Rectangle (R)"], diamond: [Diamond, "Diamond (D)"], ellipse: [Circle, "Ellipse (O)"], arrow: [ArrowUpRight, "Arrow (A)"], line: [Minus, "Line (L)"], pen: [Pencil, "Pencil (P)"], text: [Type, "Text (T)"], eraser: [Eraser, "Eraser (E)"], pan: [Hand, "Pan (H)"] } as const;
const backgrounds = ["#141722", "#ffffff", "#f4f5f7", "#edf6ff", "#fff9df", "#fff1ef", "#edf9ef"];
const colors = ["#1e1e1e", "#f8fafc", "#ce777e", "#78a78a", "#739bc3", "#9786c3", "#d5ab74"];
const fills = ["transparent", "#f8dcdd", "#d2ecd9", "#d4e8f9", "#e3ddf4", "#f8edca", "#ffffff"];
const bounds = (shape: Shape) => { if (shape.type === 'pen' && shape.points?.length) { let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity; for (const p of shape.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); } return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }; } const x = shape.x ?? 0, y = shape.y ?? 0, w = shape.w ?? 0, h = shape.h ?? 0; return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) }; };
const segmentDistance = (p: Point, a: Point, b: Point) => { const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy; const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0; return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy); };
const hitShape = (shape: Shape, p: Point, tolerance: number) => {
  const b = bounds(shape); const inside = p.x >= b.x - tolerance && p.x <= b.x + b.w + tolerance && p.y >= b.y - tolerance && p.y <= b.y + b.h + tolerance;
  if (!inside) return false;
  if (shape.type === 'text' || (shape.fill && shape.fill !== 'transparent' && ['rectangle', 'ellipse', 'diamond'].includes(shape.type))) return true;
  if (shape.type === 'pen') return !!shape.points?.some((pt, i, points) => i > 0 && segmentDistance(p, points[i - 1], pt) <= tolerance);
  if (shape.type === 'line' || shape.type === 'arrow') return segmentDistance(p, { x: shape.x!, y: shape.y! }, { x: shape.x! + shape.w!, y: shape.y! + shape.h! }) <= tolerance;
  if (shape.type === 'ellipse') { const rx = b.w / 2, ry = b.h / 2; if (!rx || !ry) return true; return Math.abs(Math.hypot((p.x - b.x - rx) / rx, (p.y - b.y - ry) / ry) - 1) * Math.min(rx, ry) <= tolerance; }
  if (shape.type === 'diamond') { const vertices = [{ x: b.x + b.w / 2, y: b.y }, { x: b.x + b.w, y: b.y + b.h / 2 }, { x: b.x + b.w / 2, y: b.y + b.h }, { x: b.x, y: b.y + b.h / 2 }]; return vertices.some((v, i) => segmentDistance(p, v, vertices[(i + 1) % 4]) <= tolerance); }
  return Math.min(Math.abs(p.x - b.x), Math.abs(p.x - b.x - b.w), Math.abs(p.y - b.y), Math.abs(p.y - b.y - b.h)) <= tolerance;
};

export function Whiteboard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shapesRef = useRef<Shape[]>([]);
  const historyRef = useRef<Shape[][]>([]);
  const redoRef = useRef<Shape[][]>([]);
  const viewport = useRef({ x: 0, y: 0, zoom: 1 });
  const drawing = useRef<{ shape?: Shape; start: Point; panning: boolean; panStart: Point }>({ start: { x: 0, y: 0 }, panning: false, panStart: { x: 0, y: 0 } });
  const [tool, setTool] = useState<Tool>("pen");
  const toolRef = useRef<Tool>("pen");
  const [color, setColor] = useState("#1e1e1e");
  const colorRef = useRef("#1e1e1e");
  const [fill, setFill] = useState("transparent");
  const fillRef = useRef("transparent");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const widthRef = useRef(2);
  const [background, setBackground] = useState("#ffffff");
  const backgroundRef = useRef("#ffffff");
  const [grid, setGrid] = useState(false);
  const gridRef = useRef(false);
  const [appearance, setAppearance] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const [textEditor, setTextEditor] = useState<{ id?: string; x: number; y: number; left: number; top: number; value: string; fontSize: number } | null>(null);
  const editingIdRef = useRef<string | null>(null);
  const textCancelledRef = useRef(false);
  const erasingRef = useRef(false);
  const erasedRef = useRef(false);
  const [version, setVersion] = useState(0);
  const [toast, setToast] = useState("");
  const [menu, setMenu] = useState(false);
  const socketRef = useRef<Socket | null>(null);
  const frameRef = useRef<number | null>(null);
  const baseline = useRef<Shape[]>([]);
  const [connected, setConnected] = useState(false);
  const connectedRef = useRef(false);
  const [roomId, setRoomId] = useState("");
  const showToast = (message: string) => { setToast(message); window.setTimeout(() => setToast(""), 1800); };
  const refresh = () => setVersion(v => v + 1);
  const scheduleRefresh = () => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => { frameRef.current = null; refresh(); });
  };

  const save = useCallback(() => {
    const before = new Map(baseline.current.map(s => [s.id, s]));
    const after = new Map(shapesRef.current.map(s => [s.id, s]));
    const remove = [...before.keys()].filter(id => !after.has(id));
    const add = [...after.values()].filter(s => !before.has(s.id) || JSON.stringify(before.get(s.id)) !== JSON.stringify(s));
    baseline.current = structuredClone(shapesRef.current);
    socketRef.current?.emit('change', { add, remove }, (result: { ok: boolean }) => { if (!result.ok) showToast('Could not save changes. Reconnect and try again.'); });
  }, []);
  const snapshot = () => { historyRef.current.push(structuredClone(shapesRef.current)); if (historyRef.current.length > 80) historyRef.current.shift(); redoRef.current = []; };
  const undo = () => { const prior = historyRef.current.pop(); if (!prior) return; redoRef.current.push(structuredClone(shapesRef.current)); shapesRef.current = prior; save(); refresh(); };
  const redo = () => { const next = redoRef.current.pop(); if (!next) return; historyRef.current.push(structuredClone(shapesRef.current)); shapesRef.current = next; save(); refresh(); };

  const point = (event: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect(); const v = viewport.current;
    return { x: (event.clientX - rect.left - v.x) / v.zoom, y: (event.clientY - rect.top - v.y) / v.zoom };
  };
  const drawShape = (ctx: CanvasRenderingContext2D, shape: Shape) => {
    ctx.strokeStyle = shape.color; ctx.lineWidth = shape.strokeWidth ?? 2; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (shape.type === 'text') { ctx.fillStyle = shape.color; ctx.font = `400 ${shape.fontSize || 22}px ui-sans-serif, system-ui, sans-serif`; ctx.textBaseline = 'top'; (shape.text || '').split('\n').forEach((line, i) => ctx.fillText(line, shape.x!, shape.y! + i * (shape.fontSize || 22) * 1.35)); return; }
    ctx.beginPath();
    if (shape.type === "rectangle") ctx.roundRect(shape.x!, shape.y!, shape.w!, shape.h!, 12);
    if (shape.type === "ellipse") ctx.ellipse(shape.x! + shape.w! / 2, shape.y! + shape.h! / 2, Math.abs(shape.w! / 2), Math.abs(shape.h! / 2), 0, 0, Math.PI * 2);
    if (shape.type === "diamond") { const x = shape.x!, y = shape.y!, w = shape.w!, h = shape.h!; ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath(); }
    if (shape.type === "line" || shape.type === "arrow") { const x = shape.x!, y = shape.y!, w = shape.w!, h = shape.h!; ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); if (shape.type === "arrow" && Math.hypot(w, h) > 1) { const a = Math.atan2(h, w), size = Math.min(16, Math.hypot(w, h) / 2); ctx.moveTo(x + w - size * Math.cos(a - Math.PI / 6), y + h - size * Math.sin(a - Math.PI / 6)); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w - size * Math.cos(a + Math.PI / 6), y + h - size * Math.sin(a + Math.PI / 6)); } }
    if (shape.type === "pen" && shape.points && shape.points.length > 1) { ctx.moveTo(shape.points[0].x, shape.points[0].y); for (let i = 1; i < shape.points.length; i++) ctx.lineTo(shape.points[i].x, shape.points[i].y); }
    if (["rectangle", "ellipse", "diamond"].includes(shape.type) && shape.fill && shape.fill !== "transparent") { ctx.fillStyle = shape.fill; ctx.fill(); }
    ctx.stroke();
  };
  const render = useCallback(() => {
    const canvas = canvasRef.current; if (!canvas) return; const rect = canvas.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) { canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr); }
    const ctx = canvas.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = backgroundRef.current; ctx.fillRect(0, 0, rect.width, rect.height);
    const v = viewport.current; ctx.save(); ctx.translate(v.x, v.y); ctx.scale(v.zoom, v.zoom);
    const gap = 24; const minX = -v.x / v.zoom, minY = -v.y / v.zoom, maxX = (rect.width - v.x) / v.zoom, maxY = (rect.height - v.y) / v.zoom;
    if (gridRef.current) { ctx.strokeStyle = backgroundRef.current === "#141722" ? "rgba(148,163,184,.13)" : "rgba(71,85,105,.12)"; ctx.lineWidth = 1 / v.zoom; ctx.beginPath(); for (let x = Math.floor(minX / gap) * gap; x < maxX; x += gap) { ctx.moveTo(x, minY); ctx.lineTo(x, maxY); } for (let y = Math.floor(minY / gap) * gap; y < maxY; y += gap) { ctx.moveTo(minX, y); ctx.lineTo(maxX, y); } ctx.stroke(); }
    shapesRef.current.forEach(shape => { if (shape.id !== editingIdRef.current) drawShape(ctx, shape); }); if (drawing.current.shape) drawShape(ctx, drawing.current.shape); ctx.restore();
    const selected = shapesRef.current.find(shape => shape.id === selectedRef.current);
    if (selected && selected.id !== editingIdRef.current) { const b = bounds(selected), pad = 6 / v.zoom; ctx.save(); ctx.translate(v.x, v.y); ctx.scale(v.zoom, v.zoom); ctx.strokeStyle = '#7664e9'; ctx.lineWidth = 1 / v.zoom; ctx.setLineDash([5 / v.zoom, 4 / v.zoom]); ctx.strokeRect(b.x - pad, b.y - pad, b.w + 2 * pad, b.h + 2 * pad); ctx.restore(); }
  }, []);

  useEffect(() => { render(); }, [render, version, textEditor?.id]);
  useEffect(() => {
    try { const prefs = JSON.parse(localStorage.getItem('sync-board-appearance') || '{}'); if (backgrounds.includes(prefs.background)) { backgroundRef.current = prefs.background; setBackground(prefs.background); const defaultColor = prefs.background === '#141722' ? '#f8fafc' : '#1e1e1e'; colorRef.current = defaultColor; setColor(defaultColor); } if (typeof prefs.grid === 'boolean') { gridRef.current = prefs.grid; setGrid(prefs.grid); } } catch { /* Keep defaults if saved preferences are invalid. */ }
    const url = new URL(window.location.href); let id = url.searchParams.get('room');
    if (!id || !/^[a-zA-Z0-9_-]{12,80}$/.test(id)) { id = crypto.randomUUID(); url.searchParams.set('room', id); window.history.replaceState(null, '', url); }
    setRoomId(id); const socket = io(); socketRef.current = socket;
    socket.on('connect', () => { socket.emit('join', id, (result: { ok: boolean; shapes: Shape[] }) => { if (result.ok) { shapesRef.current = result.shapes; baseline.current = structuredClone(result.shapes); connectedRef.current = true; setConnected(true); refresh(); } }); });
    socket.on('disconnect', () => { connectedRef.current = false; setConnected(false); });
    socket.on('board', (shapes: Shape[]) => { shapesRef.current = shapes; baseline.current = structuredClone(shapes); refresh(); });
    const resize = () => render(); window.addEventListener("resize", resize);
    const canvas = canvasRef.current!;
    const wheel = (e: WheelEvent) => { e.preventDefault(); const old = viewport.current.zoom; const next = Math.min(3, Math.max(.25, old * Math.exp(-e.deltaY * .001))); const rect = canvas.getBoundingClientRect(); const px = e.clientX - rect.left, py = e.clientY - rect.top; viewport.current.x = px - (px - viewport.current.x) * (next / old); viewport.current.y = py - (py - viewport.current.y) * (next / old); viewport.current.zoom = next; scheduleRefresh(); };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => { socket.disconnect(); socketRef.current = null; window.removeEventListener("resize", resize); canvas.removeEventListener("wheel", wheel); if (frameRef.current !== null) { cancelAnimationFrame(frameRef.current); frameRef.current = null; } };
  }, [render]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return; const meta = e.ctrlKey || e.metaKey; if (meta && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; } if (meta && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; } if (meta || e.altKey) return; const shortcuts: Record<string, Tool> = { v: "select", r: "rectangle", d: "diamond", o: "ellipse", a: "arrow", l: "line", p: "pen", h: "pan", t: "text", e: "eraser" }; if (shortcuts[e.key.toLowerCase()]) choose(shortcuts[e.key.toLowerCase()]); if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRef.current && connectedRef.current) { e.preventDefault(); snapshot(); shapesRef.current = shapesRef.current.filter(s => s.id !== selectedRef.current); selectedRef.current = null; setSelectedId(null); save(); refresh(); } if (e.key === "Escape") { drawing.current.shape = undefined; selectedRef.current = null; setSelectedId(null); refresh(); } };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });
  const choose = (next: Tool) => { toolRef.current = next; setTool(next); if (next !== 'select') { selectedRef.current = null; setSelectedId(null); refresh(); } };
  const eraseAt = (p: Point) => { const hit = [...shapesRef.current].reverse().find(s => hitShape(s, p, Math.max(8 / viewport.current.zoom, (s.strokeWidth || 2) / 2))); if (!hit) return; if (!erasedRef.current) { snapshot(); erasedRef.current = true; } shapesRef.current = shapesRef.current.filter(s => s.id !== hit.id); if (selectedRef.current === hit.id) { selectedRef.current = null; setSelectedId(null); } scheduleRefresh(); };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { if (!connectedRef.current || e.button === 2) return; if (textEditor) { e.preventDefault(); commitText(textEditor.value); return; } e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); const pan = toolRef.current === "pan" || e.button === 1 || e.shiftKey; drawing.current = { start: p, panning: pan, panStart: { x: e.clientX - viewport.current.x, y: e.clientY - viewport.current.y } }; if (!pan && toolRef.current === 'eraser') { erasingRef.current = true; erasedRef.current = false; eraseAt(p); return; } if (!pan && toolRef.current === 'text') { e.preventDefault(); textCancelledRef.current = false; setTextEditor({ x: p.x, y: p.y, left: e.clientX, top: e.clientY, value: '', fontSize: 22 }); return; } if (!pan && toolRef.current === 'select') { const tolerance = 8 / viewport.current.zoom; const hit = [...shapesRef.current].reverse().find(s => { const b = bounds(s); return p.x >= b.x - tolerance && p.x <= b.x + b.w + tolerance && p.y >= b.y - tolerance && p.y <= b.y + b.h + tolerance; }); selectedRef.current = hit?.id ?? null; setSelectedId(hit?.id ?? null); if (hit) { colorRef.current = hit.color; setColor(hit.color); fillRef.current = hit.fill ?? 'transparent'; setFill(fillRef.current); widthRef.current = hit.strokeWidth ?? 2; setStrokeWidth(widthRef.current); } refresh(); return; } if (!pan) { snapshot(); const type = toolRef.current as Shape["type"]; drawing.current.shape = { id: crypto.randomUUID(), type, color: colorRef.current, fill: fillRef.current, strokeWidth: widthRef.current, x: p.x, y: p.y, w: 0, h: 0, points: type === "pen" ? [p] : undefined }; } };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => { const state = drawing.current; if (state.panning) { viewport.current.x = e.clientX - state.panStart.x; viewport.current.y = e.clientY - state.panStart.y; scheduleRefresh(); return; } if (erasingRef.current) { eraseAt(point(e)); return; } const shape = state.shape; if (!shape) return; const p = point(e); if (shape.type === "pen") shape.points!.push(p); else { shape.w = p.x - state.start.x; shape.h = p.y - state.start.y; } scheduleRefresh(); };
  const up = () => { if (erasingRef.current) { erasingRef.current = false; if (erasedRef.current) save(); erasedRef.current = false; } const shape = drawing.current.shape; if (shape && (shape.type !== "pen" || shape.points!.length > 1)) { shapesRef.current.push(shape); save(); } else if (shape) historyRef.current.pop(); drawing.current.shape = undefined; drawing.current.panning = false; refresh(); };
  const cancelText = () => { textCancelledRef.current = true; editingIdRef.current = null; setTextEditor(null); refresh(); };
  const commitText = (value: string) => { const editor = textEditor; if (!editor || textCancelledRef.current) return; if (!connectedRef.current) { showToast('Reconnecting — your text is still here.'); return; } editingIdRef.current = null; setTextEditor(null); if (!value.trim()) { refresh(); return; } const text = value.replace(/\s+$/, '').slice(0, 2000), fontSize = editor.fontSize; const ctx = canvasRef.current!.getContext('2d')!; ctx.font = `400 ${fontSize}px ui-sans-serif, system-ui, sans-serif`; const lines = text.split('\n'); const w = Math.max(1, ...lines.map(line => ctx.measureText(line).width)), h = lines.length * fontSize * 1.35; const existing = editor.id ? shapesRef.current.find(s => s.id === editor.id) : undefined; if (editor.id && !existing) { showToast('This text was removed by a collaborator.'); refresh(); return; } if (existing && existing.text === text && (existing.fontSize || 22) === fontSize) { refresh(); return; } snapshot(); if (editor.id) shapesRef.current = shapesRef.current.map(s => s.id === editor.id ? { ...s, text, w, h, fontSize } : s); else shapesRef.current.push({ id: crypto.randomUUID(), type: 'text', x: editor.x, y: editor.y, w, h, text, fontSize, color: colorRef.current }); save(); refresh(); };
  const editText = (e: React.MouseEvent<HTMLCanvasElement>) => { if (!connectedRef.current || erasingRef.current || toolRef.current === 'eraser') return; const hit = [...shapesRef.current].reverse().find(s => s.type === 'text' && hitShape(s, point(e), 4 / viewport.current.zoom)); if (!hit) return; textCancelledRef.current = false; editingIdRef.current = hit.id; colorRef.current = hit.color; setColor(hit.color); selectedRef.current = hit.id; setSelectedId(hit.id); const rect = e.currentTarget.getBoundingClientRect(); const v = viewport.current; setTextEditor({ id: hit.id, x: hit.x!, y: hit.y!, left: rect.left + v.x + hit.x! * v.zoom, top: rect.top + v.y + hit.y! * v.zoom, value: hit.text || '', fontSize: hit.fontSize || 22 }); };
  const clear = () => { if (!shapesRef.current.length || !confirm("Clear every shape from this board?")) return; snapshot(); shapesRef.current = []; save(); refresh(); showToast("Board cleared"); };
  const resetView = () => { viewport.current = { x: 0, y: 0, zoom: 1 }; refresh(); };
  const exportPng = () => { const c = canvasRef.current!; const a = document.createElement("a"); a.download = "sync-board.png"; a.href = c.toDataURL("image/png"); a.click(); setMenu(false); showToast("PNG exported"); };
  const exportJson = () => { const a = document.createElement("a"); a.download = "sync-board.json"; a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, shapes: shapesRef.current }, null, 2)], { type: "application/json" })); a.click(); URL.revokeObjectURL(a.href); setMenu(false); showToast("Board data exported"); };
  const share = async () => { await navigator.clipboard.writeText(location.href); showToast("Room link copied — anyone with it can edit"); };
  const updateSelected = (change: Partial<Shape>) => { if (!selectedRef.current || !connectedRef.current || !shapesRef.current.some(s => s.id === selectedRef.current)) return; snapshot(); shapesRef.current = shapesRef.current.map(s => s.id === selectedRef.current ? { ...s, ...change } : s); save(); refresh(); };
  const setCanvasBackground = (value: string) => { backgroundRef.current = value; setBackground(value); localStorage.setItem('sync-board-appearance', JSON.stringify({ background: value, grid: gridRef.current })); if (value !== '#141722' && colorRef.current === '#f8fafc') { colorRef.current = '#1e1e1e'; setColor('#1e1e1e'); } else if (value === '#141722' && colorRef.current === '#1e1e1e') { colorRef.current = '#f8fafc'; setColor('#f8fafc'); } refresh(); };
  const toggleGrid = () => { const next = !gridRef.current; gridRef.current = next; setGrid(next); localStorage.setItem('sync-board-appearance', JSON.stringify({ background: backgroundRef.current, grid: next })); refresh(); };
  const changeZoom = (factor: number) => { const canvas = canvasRef.current!; const rect = canvas.getBoundingClientRect(); const v = viewport.current; const next = Math.min(3, Math.max(.25, v.zoom * factor)); v.x = rect.width / 2 - (rect.width / 2 - v.x) * next / v.zoom; v.y = rect.height / 2 - (rect.height / 2 - v.y) * next / v.zoom; v.zoom = next; refresh(); };
  return <section className="board">
    <canvas ref={canvasRef} className="canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={editText} />
    {textEditor && <div className="text-editor" style={{ left: Math.max(8, Math.min(textEditor.left, window.innerWidth - 320)), top: Math.max(8, Math.min(textEditor.top, window.innerHeight - 145)) }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commitText(textEditor.value); }}>
      <textarea autoFocus aria-label="Type text on canvas" placeholder="Start typing…" maxLength={2000} wrap="off" rows={Math.min(8, Math.max(2, textEditor.value.split('\n').length))} value={textEditor.value} style={{ color: colorRef.current, background: backgroundRef.current === '#141722' ? '#242632' : '#fff', fontSize: Math.max(14, Math.min(40, textEditor.fontSize * viewport.current.zoom)) }} onChange={e => setTextEditor({ ...textEditor, value: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); cancelText(); } if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); commitText(textEditor.value); } }} />
      <div className="text-editor-actions"><label>Size <select aria-label="Text size" value={textEditor.fontSize} onChange={e => setTextEditor({ ...textEditor, fontSize: Number(e.target.value) })}><option value={16}>Small</option><option value={22}>Medium</option><option value={30}>Large</option><option value={40}>Extra large</option></select></label><span className="text-editor-spacer"/><button type="button" onClick={cancelText}>Cancel</button><button type="button" className="text-done" onClick={() => commitText(textEditor.value)}>Done</button></div>
      <div className="text-editor-tip">Enter for a new line · Ctrl+Enter to finish · Esc to cancel</div>
    </div>}
    <div className="brand-panel"><button className="icon-btn menu-trigger" title="Open board menu" aria-label="Open board menu" aria-expanded={menu} onClick={() => { setMenu(!menu); setAppearance(false); }}><Menu size={19} strokeWidth={1.7}/></button><span className="mark">✦</span><span className="brand-name">Sync<span>Board</span></span><span className="room">{roomId.slice(0, 8)}</span></div>
    <div className="right-actions"><button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!connected || !historyRef.current.length} onClick={undo}><Undo2 size={19} strokeWidth={1.7}/></button><button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!connected || !redoRef.current.length} onClick={redo}><Redo2 size={19} strokeWidth={1.7}/></button><span className="divider"/><button className="appearance-trigger" onClick={() => { setAppearance(!appearance); setMenu(false); }} aria-expanded={appearance} title="Canvas background and grid"><Settings2 size={17} strokeWidth={1.7}/><span>Background</span></button><button className="icon-btn share" onClick={share}><Share2 size={16} strokeWidth={1.7}/><span>Share</span></button></div>
    {menu && <div className="menu"><div className="menu-title">Board</div><button onClick={exportPng}>⇩ <span>Export as PNG</span></button><button onClick={exportJson}>▤ <span>Export board data</span></button><button onClick={() => { setAppearance(true); setMenu(false); }}>◐ <span>Canvas appearance</span></button><div className="menu-separator"/><button onClick={clear}>⌫ <span>Clear board</span></button></div>}
    {appearance && <aside className="appearance-panel"><div className="panel-heading"><div><h2>Canvas background</h2></div><button className="icon-btn" aria-label="Close canvas appearance" onClick={() => setAppearance(false)}>×</button></div><p>Choose a color</p><div className="swatches">{backgrounds.map((item, i) => <button key={item} className={`swatch ${background === item ? 'selected' : ''}`} style={{ background: item }} title={["Midnight", "White", "Cloud", "Sky", "Cream", "Rose", "Mint"][i]} aria-label={`${["Midnight", "White", "Cloud", "Sky", "Cream", "Rose", "Mint"][i]} background`} aria-pressed={background === item} onClick={() => setCanvasBackground(item)} />)}</div><div className="panel-divider"/><div className="grid-row"><div><strong>Grid</strong><small>Show a guide on your canvas</small></div><button className={`toggle ${grid ? 'on' : ''}`} role="switch" aria-checked={grid} aria-label="Show grid" onClick={toggleGrid}><span/></button></div><p className="local-note">Appearance is saved on this device.</p></aside>}
    <nav className="toolbar" aria-label="Drawing tools">{(["pan", "select", "rectangle", "diamond", "ellipse", "arrow", "line", "pen", "text", "eraser"] as Tool[]).map((item, i) => { const Icon = toolInfo[item][0]; return <span className="tool-wrap" key={item}><button className={`icon-btn tool-btn ${tool === item ? "active" : ""}`} aria-label={toolInfo[item][1]} aria-pressed={tool === item} title={toolInfo[item][1]} onClick={() => choose(item)}><Icon size={19} strokeWidth={1.6}/></button>{i === 0 && <span className="divider"/>}</span>; })}</nav>
    <aside className="style-panel"><div className="style-title"><span className="eyebrow">Drawing style</span><span className="style-badge">{selectedId ? 'Selected' : tool === 'pan' ? 'Canvas' : tool}</span></div><p>Stroke</p><div className="swatches">{colors.map(item => <button key={item} className={`swatch ${color === item ? 'selected' : ''}`} style={{ background: item }} title={`Stroke ${item}`} aria-label={`Stroke color ${item}`} aria-pressed={color === item} onClick={() => { colorRef.current = item; setColor(item); updateSelected({ color: item }); }} />)}<label className="custom-color" title="Custom stroke color">+<input aria-label="Custom stroke color" type="color" value={color} onChange={e => { colorRef.current = e.target.value; setColor(e.target.value); updateSelected({ color: e.target.value }); }}/></label></div><p>Fill</p><div className="swatches">{fills.map(item => <button key={item} className={`swatch ${item === 'transparent' ? 'transparent-swatch' : ''} ${fill === item ? 'selected' : ''}`} style={{ backgroundColor: item === 'transparent' ? '#fff' : item }} title={item === 'transparent' ? 'No fill' : `Fill ${item}`} aria-label={item === 'transparent' ? 'Transparent fill' : `Fill color ${item}`} aria-pressed={fill === item} onClick={() => { fillRef.current = item; setFill(item); updateSelected({ fill: item }); }} />)}<label className="custom-color" title="Custom fill color">+<input aria-label="Custom fill color" type="color" value={fill === 'transparent' ? '#ffffff' : fill} onChange={e => { fillRef.current = e.target.value; setFill(e.target.value); updateSelected({ fill: e.target.value }); }}/></label></div><p>Stroke width</p><div className="width-options">{[1, 2, 4, 6].map(n => <button key={n} className={strokeWidth === n ? 'selected' : ''} aria-label={`Stroke width ${n}`} aria-pressed={strokeWidth === n} onClick={() => { widthRef.current = n; setStrokeWidth(n); updateSelected({ strokeWidth: n }); }}><span style={{ height: n }}/></button>)}</div><p className="style-hint">{selectedId ? 'Editing selected shape · double-click text to edit' : 'Choose a style or select a shape to edit'}</p></aside>
    {toast && <div className="toast">{toast}</div>}<div className="bottom-left"><div className="zoom-controls"><button className="icon-btn" aria-label="Zoom out" onClick={() => changeZoom(.8)}>−</button><button className="zoom-value" title="Reset zoom" onClick={resetView}>{Math.round(viewport.current.zoom * 100)}%</button><button className="icon-btn" aria-label="Zoom in" onClick={() => changeZoom(1.25)}>+</button></div><div className="status"><span className={`dot ${connected ? '' : 'offline'}`} /> {connected ? 'Connected' : 'Connecting…'}</div></div>
  </section>;
}
