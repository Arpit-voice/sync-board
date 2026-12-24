"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type Tool = "select" | "rectangle" | "ellipse" | "diamond" | "line" | "arrow" | "pen" | "pan";
type Point = { x: number; y: number };
type Shape = { id: string; type: Exclude<Tool, "pan" | "select">; color: string; fill?: string; strokeWidth?: number; points?: Point[]; x?: number; y?: number; w?: number; h?: number };
const toolInfo: Record<Tool, [string, string]> = { select: ["↖", "Select (V)"], rectangle: ["▭", "Rectangle (R)"], diamond: ["◇", "Diamond (D)"], ellipse: ["○", "Ellipse (O)"], arrow: ["↗", "Arrow (A)"], line: ["╱", "Line (L)"], pen: ["✎", "Pencil (P)"], pan: ["✋", "Pan (H)"] };
const backgrounds = ["#141722", "#ffffff", "#f4f5f7", "#edf6ff", "#fff9df", "#fff1ef", "#edf9ef"];
const colors = ["#1e1e1e", "#f8fafc", "#e03131", "#2f9e44", "#1971c2", "#6741d9", "#f08c00"];
const fills = ["transparent", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#d0bfff", "#ffec99", "#ffffff"];
const bounds = (shape: Shape) => { if (shape.type === 'pen' && shape.points?.length) { let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity; for (const p of shape.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); } return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }; } const x = shape.x ?? 0, y = shape.y ?? 0, w = shape.w ?? 0, h = shape.h ?? 0; return { x: Math.min(x, x + w), y: Math.min(y, y + h), w: Math.abs(w), h: Math.abs(h) }; };

export function Whiteboard() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const shapesRef = useRef<Shape[]>([]);
  const historyRef = useRef<Shape[][]>([]);
  const redoRef = useRef<Shape[][]>([]);
  const viewport = useRef({ x: 0, y: 0, zoom: 1 });
  const drawing = useRef<{ shape?: Shape; start: Point; panning: boolean; panStart: Point }>({ start: { x: 0, y: 0 }, panning: false, panStart: { x: 0, y: 0 } });
  const [tool, setTool] = useState<Tool>("pen");
  const toolRef = useRef<Tool>("pen");
  const [color, setColor] = useState("#f8fafc");
  const colorRef = useRef("#f8fafc");
  const [fill, setFill] = useState("transparent");
  const fillRef = useRef("transparent");
  const [strokeWidth, setStrokeWidth] = useState(2);
  const widthRef = useRef(2);
  const [background, setBackground] = useState("#141722");
  const backgroundRef = useRef("#141722");
  const [grid, setGrid] = useState(true);
  const gridRef = useRef(true);
  const [appearance, setAppearance] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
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
    ctx.beginPath();
    if (shape.type === "rectangle") ctx.rect(shape.x!, shape.y!, shape.w!, shape.h!);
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
    shapesRef.current.forEach(shape => drawShape(ctx, shape)); if (drawing.current.shape) drawShape(ctx, drawing.current.shape); ctx.restore();
    const selected = shapesRef.current.find(shape => shape.id === selectedRef.current);
    if (selected) { const b = bounds(selected), pad = 6 / v.zoom; ctx.save(); ctx.translate(v.x, v.y); ctx.scale(v.zoom, v.zoom); ctx.strokeStyle = '#7664e9'; ctx.lineWidth = 1 / v.zoom; ctx.setLineDash([5 / v.zoom, 4 / v.zoom]); ctx.strokeRect(b.x - pad, b.y - pad, b.w + 2 * pad, b.h + 2 * pad); ctx.restore(); }
  }, []);

  useEffect(() => { render(); }, [render, version]);
  useEffect(() => {
    try { const prefs = JSON.parse(localStorage.getItem('sync-board-appearance') || '{}'); if (backgrounds.includes(prefs.background)) { backgroundRef.current = prefs.background; setBackground(prefs.background); if (prefs.background !== '#141722') { colorRef.current = '#1e1e1e'; setColor('#1e1e1e'); } } if (typeof prefs.grid === 'boolean') { gridRef.current = prefs.grid; setGrid(prefs.grid); } } catch { /* Keep defaults if saved preferences are invalid. */ }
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
    const key = (e: KeyboardEvent) => { if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return; const meta = e.ctrlKey || e.metaKey; if (meta && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; } if (meta && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; } if (meta || e.altKey) return; const shortcuts: Record<string, Tool> = { v: "select", r: "rectangle", d: "diamond", o: "ellipse", a: "arrow", l: "line", p: "pen", h: "pan" }; if (shortcuts[e.key.toLowerCase()]) choose(shortcuts[e.key.toLowerCase()]); if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRef.current && connectedRef.current) { e.preventDefault(); snapshot(); shapesRef.current = shapesRef.current.filter(s => s.id !== selectedRef.current); selectedRef.current = null; setSelectedId(null); save(); refresh(); } if (e.key === "Escape") { drawing.current.shape = undefined; selectedRef.current = null; setSelectedId(null); refresh(); } };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });
  const choose = (next: Tool) => { toolRef.current = next; setTool(next); if (next !== 'select') { selectedRef.current = null; setSelectedId(null); refresh(); } };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { if (!connectedRef.current || e.button === 2) return; e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); const pan = toolRef.current === "pan" || e.button === 1 || e.shiftKey; drawing.current = { start: p, panning: pan, panStart: { x: e.clientX - viewport.current.x, y: e.clientY - viewport.current.y } }; if (!pan && toolRef.current === 'select') { const tolerance = 8 / viewport.current.zoom; const hit = [...shapesRef.current].reverse().find(s => { const b = bounds(s); return p.x >= b.x - tolerance && p.x <= b.x + b.w + tolerance && p.y >= b.y - tolerance && p.y <= b.y + b.h + tolerance; }); selectedRef.current = hit?.id ?? null; setSelectedId(hit?.id ?? null); if (hit) { colorRef.current = hit.color; setColor(hit.color); fillRef.current = hit.fill ?? 'transparent'; setFill(fillRef.current); widthRef.current = hit.strokeWidth ?? 2; setStrokeWidth(widthRef.current); } refresh(); return; } if (!pan) { snapshot(); const type = toolRef.current as Shape["type"]; drawing.current.shape = { id: crypto.randomUUID(), type, color: colorRef.current, fill: fillRef.current, strokeWidth: widthRef.current, x: p.x, y: p.y, w: 0, h: 0, points: type === "pen" ? [p] : undefined }; } };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => { const state = drawing.current; if (state.panning) { viewport.current.x = e.clientX - state.panStart.x; viewport.current.y = e.clientY - state.panStart.y; scheduleRefresh(); return; } const shape = state.shape; if (!shape) return; const p = point(e); if (shape.type === "pen") shape.points!.push(p); else { shape.w = p.x - state.start.x; shape.h = p.y - state.start.y; } scheduleRefresh(); };
  const up = () => { const shape = drawing.current.shape; if (shape && (shape.type !== "pen" || shape.points!.length > 1)) { shapesRef.current.push(shape); save(); } else if (shape) historyRef.current.pop(); drawing.current.shape = undefined; drawing.current.panning = false; refresh(); };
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
    <canvas ref={canvasRef} className="canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    <div className="brand-panel"><button className="icon-btn menu-trigger" title="Open board menu" aria-label="Open board menu" aria-expanded={menu} onClick={() => { setMenu(!menu); setAppearance(false); }}>☰</button><span className="mark">✦</span><span className="brand-name">Sync<span>Board</span></span><span className="room">{roomId.slice(0, 8)}</span></div>
    <div className="right-actions"><button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!connected || !historyRef.current.length} onClick={undo}>↶</button><button className="icon-btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!connected || !redoRef.current.length} onClick={redo}>↷</button><span className="divider"/><button className="icon-btn share" onClick={share}>↗ <span>Share</span></button></div>
    {menu && <div className="menu"><div className="menu-title">BOARD MENU</div><button onClick={exportPng}>⇩ <span>Export as PNG</span></button><button onClick={exportJson}>▤ <span>Export board data</span></button><button onClick={() => { setAppearance(true); setMenu(false); }}>◐ <span>Canvas appearance</span></button><div className="menu-separator"/><button onClick={clear}>⌫ <span>Clear board</span></button></div>}
    {appearance && <aside className="appearance-panel"><div className="panel-heading"><div><span className="eyebrow">MAKE IT YOURS</span><h2>Canvas appearance</h2></div><button className="icon-btn" aria-label="Close canvas appearance" onClick={() => setAppearance(false)}>×</button></div><p>Background</p><div className="swatches">{backgrounds.map((item, i) => <button key={item} className={`swatch ${background === item ? 'selected' : ''}`} style={{ background: item }} title={["Midnight", "White", "Cloud", "Sky", "Cream", "Rose", "Mint"][i]} aria-label={`${["Midnight", "White", "Cloud", "Sky", "Cream", "Rose", "Mint"][i]} background`} aria-pressed={background === item} onClick={() => setCanvasBackground(item)} />)}</div><div className="panel-divider"/><div className="grid-row"><div><strong>Grid</strong><small>Show a guide on your canvas</small></div><button className={`toggle ${grid ? 'on' : ''}`} role="switch" aria-checked={grid} aria-label="Show grid" onClick={toggleGrid}><span/></button></div><p className="local-note">Appearance is saved on this device.</p></aside>}
    <nav className="toolbar" aria-label="Drawing tools">{(["pan", "select", "rectangle", "diamond", "ellipse", "arrow", "line", "pen"] as Tool[]).map((item, i) => <span className="tool-wrap" key={item}><button className={`icon-btn tool-btn ${tool === item ? "active" : ""}`} aria-label={toolInfo[item][1]} aria-pressed={tool === item} title={toolInfo[item][1]} onClick={() => choose(item)}>{toolInfo[item][0]}</button>{i === 0 && <span className="divider"/>}</span>)}</nav>
    <aside className="style-panel"><div className="style-title"><span className="eyebrow">DRAWING STYLE</span><span className="style-badge">{selectedId ? 'Selected' : tool === 'pan' ? 'Canvas' : tool}</span></div><p>Stroke</p><div className="swatches">{colors.map(item => <button key={item} className={`swatch ${color === item ? 'selected' : ''}`} style={{ background: item }} title={`Stroke ${item}`} aria-label={`Stroke color ${item}`} aria-pressed={color === item} onClick={() => { colorRef.current = item; setColor(item); updateSelected({ color: item }); }} />)}<label className="custom-color" title="Custom stroke color">+<input aria-label="Custom stroke color" type="color" value={color} onChange={e => { colorRef.current = e.target.value; setColor(e.target.value); updateSelected({ color: e.target.value }); }}/></label></div><p>Fill</p><div className="swatches">{fills.map(item => <button key={item} className={`swatch ${item === 'transparent' ? 'transparent-swatch' : ''} ${fill === item ? 'selected' : ''}`} style={{ backgroundColor: item === 'transparent' ? '#fff' : item }} title={item === 'transparent' ? 'No fill' : `Fill ${item}`} aria-label={item === 'transparent' ? 'Transparent fill' : `Fill color ${item}`} aria-pressed={fill === item} onClick={() => { fillRef.current = item; setFill(item); updateSelected({ fill: item }); }} />)}<label className="custom-color" title="Custom fill color">+<input aria-label="Custom fill color" type="color" value={fill === 'transparent' ? '#ffffff' : fill} onChange={e => { fillRef.current = e.target.value; setFill(e.target.value); updateSelected({ fill: e.target.value }); }}/></label></div><p>Stroke width</p><div className="width-options">{[1, 2, 4, 6].map(n => <button key={n} className={strokeWidth === n ? 'selected' : ''} aria-label={`Stroke width ${n}`} aria-pressed={strokeWidth === n} onClick={() => { widthRef.current = n; setStrokeWidth(n); updateSelected({ strokeWidth: n }); }}><span style={{ height: n }}/></button>)}</div><p className="style-hint">{selectedId ? 'Editing selected shape' : 'Choose a style, or select a shape to edit'}</p></aside>
    {toast && <div className="toast">{toast}</div>}<div className="bottom-left"><div className="zoom-controls"><button className="icon-btn" aria-label="Zoom out" onClick={() => changeZoom(.8)}>−</button><button className="zoom-value" title="Reset zoom" onClick={resetView}>{Math.round(viewport.current.zoom * 100)}%</button><button className="icon-btn" aria-label="Zoom in" onClick={() => changeZoom(1.25)}>+</button></div><div className="status"><span className={`dot ${connected ? '' : 'offline'}`} /> {connected ? 'Connected' : 'Connecting…'}</div></div><button className="appearance-button" onClick={() => { setAppearance(!appearance); setMenu(false); }} title="Canvas appearance">◐ <span>Canvas</span></button>
  </section>;
}
