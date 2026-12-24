"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

type Tool = "select" | "rectangle" | "ellipse" | "pen" | "pan";
type Point = { x: number; y: number };
type Shape = { id: string; type: Exclude<Tool, "select" | "pan">; color: string; points?: Point[]; x?: number; y?: number; w?: number; h?: number };
const toolInfo: Record<Tool, [string, string]> = { select: ["↖", "Select (V)"], rectangle: ["▭", "Rectangle (R)"], ellipse: ["○", "Ellipse (O)"], pen: ["✎", "Draw (P)"], pan: ["✋", "Pan (H / Space)"] };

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
    ctx.strokeStyle = shape.color; ctx.lineWidth = 2 / viewport.current.zoom; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (shape.type === "rectangle") ctx.strokeRect(shape.x!, shape.y!, shape.w!, shape.h!);
    if (shape.type === "ellipse") { ctx.beginPath(); ctx.ellipse(shape.x! + shape.w! / 2, shape.y! + shape.h! / 2, Math.abs(shape.w! / 2), Math.abs(shape.h! / 2), 0, 0, Math.PI * 2); ctx.stroke(); }
    if (shape.type === "pen" && shape.points && shape.points.length > 1) { ctx.beginPath(); ctx.moveTo(shape.points[0].x, shape.points[0].y); shape.points.slice(1).forEach(p => ctx.lineTo(p.x, p.y)); ctx.stroke(); }
  };
  const render = useCallback(() => {
    const canvas = canvasRef.current; if (!canvas) return; const rect = canvas.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) { canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr); }
    const ctx = canvas.getContext("2d")!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = "#141722"; ctx.fillRect(0, 0, rect.width, rect.height);
    const v = viewport.current; ctx.save(); ctx.translate(v.x, v.y); ctx.scale(v.zoom, v.zoom);
    const gap = 24; const minX = -v.x / v.zoom, minY = -v.y / v.zoom, maxX = (rect.width - v.x) / v.zoom, maxY = (rect.height - v.y) / v.zoom;
    ctx.strokeStyle = "rgba(148,163,184,.13)"; ctx.lineWidth = 1 / v.zoom; for (let x = Math.floor(minX / gap) * gap; x < maxX; x += gap) { ctx.beginPath(); ctx.moveTo(x, minY); ctx.lineTo(x, maxY); ctx.stroke(); } for (let y = Math.floor(minY / gap) * gap; y < maxY; y += gap) { ctx.beginPath(); ctx.moveTo(minX, y); ctx.lineTo(maxX, y); ctx.stroke(); }
    shapesRef.current.forEach(shape => drawShape(ctx, shape)); if (drawing.current.shape) drawShape(ctx, drawing.current.shape); ctx.restore();
  }, []);

  useEffect(() => { render(); }, [render, version]);
  useEffect(() => {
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
    const key = (e: KeyboardEvent) => { const meta = e.ctrlKey || e.metaKey; if (meta && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); } if (meta && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); } if (e.key === "v") choose("select"); if (e.key === "r") choose("rectangle"); if (e.key === "o") choose("ellipse"); if (e.key === "p") choose("pen"); if (e.key === "h") choose("pan"); if (e.key === "Escape") { drawing.current.shape = undefined; refresh(); } };
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key);
  });
  const choose = (next: Tool) => { toolRef.current = next; setTool(next); };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => { if (!connectedRef.current) return; e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); const pan = toolRef.current === "pan" || e.button === 1 || e.shiftKey; drawing.current = { start: p, panning: pan, panStart: { x: e.clientX - viewport.current.x, y: e.clientY - viewport.current.y } }; if (!pan && toolRef.current !== "select") { snapshot(); const type = toolRef.current as Shape["type"]; drawing.current.shape = { id: crypto.randomUUID(), type, color: colorRef.current, x: p.x, y: p.y, w: 0, h: 0, points: type === "pen" ? [p] : undefined }; } };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => { const state = drawing.current; if (state.panning) { viewport.current.x = e.clientX - state.panStart.x; viewport.current.y = e.clientY - state.panStart.y; scheduleRefresh(); return; } const shape = state.shape; if (!shape) return; const p = point(e); if (shape.type === "pen") shape.points!.push(p); else { shape.w = p.x - state.start.x; shape.h = p.y - state.start.y; } scheduleRefresh(); };
  const up = () => { const shape = drawing.current.shape; if (shape && (shape.type !== "pen" || shape.points!.length > 1)) { shapesRef.current.push(shape); save(); } else if (shape) historyRef.current.pop(); drawing.current.shape = undefined; drawing.current.panning = false; refresh(); };
  const clear = () => { if (!shapesRef.current.length || !confirm("Clear every shape from this board?")) return; snapshot(); shapesRef.current = []; save(); refresh(); showToast("Board cleared"); };
  const resetView = () => { viewport.current = { x: 0, y: 0, zoom: 1 }; refresh(); };
  const exportPng = () => { const c = canvasRef.current!; const a = document.createElement("a"); a.download = "sync-board.png"; a.href = c.toDataURL("image/png"); a.click(); setMenu(false); showToast("PNG exported"); };
  const exportJson = () => { const a = document.createElement("a"); a.download = "sync-board.json"; a.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, shapes: shapesRef.current }, null, 2)], { type: "application/json" })); a.click(); URL.revokeObjectURL(a.href); setMenu(false); showToast("Board data exported"); };
  const share = async () => { await navigator.clipboard.writeText(location.href); showToast("Room link copied — anyone with it can edit"); };
  return <section className="board">
    <canvas ref={canvasRef} className="canvas" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
    <header className="topbar"><div className="brand"><span className="mark">✦</span> Sync-Board <span className="room">Room {roomId.slice(0, 8)}</span></div><div className="actions"><button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!connected || !historyRef.current.length} onClick={undo}>↶</button><button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!connected || !redoRef.current.length} onClick={redo}>↷</button><button className="icon-btn" title="Export options" onClick={() => setMenu(!menu)}>⇩</button><button className="icon-btn share" onClick={share}>Share</button></div></header>
    {menu && <div className="menu"><button onClick={exportPng}>Export as PNG</button><button onClick={exportJson}>Export board data</button><button onClick={clear}>Clear board</button></div>}
    <nav className="toolbar">{(["rectangle", "ellipse", "pen", "pan"] as Tool[]).map(item => <button key={item} className={`icon-btn ${tool === item ? "active" : ""}`} title={toolInfo[item][1]} onClick={() => choose(item)}>{toolInfo[item][0]}</button>)}<span className="divider"/><input title="Stroke color" type="color" value={color} onChange={e => { colorRef.current = e.target.value; setColor(e.target.value); }} /><button className="icon-btn" title="Reset view" onClick={resetView}>⌾</button></nav>
    {toast && <div className="toast">{toast}</div>}<div className="status"><span className="dot" /> {connected ? 'Connected' : 'Connecting…'} <span>·</span> {shapesRef.current.length} shapes <span>·</span> {Math.round(viewport.current.zoom * 100)}%</div><div className="shortcuts">Scroll to zoom · Shift-drag to pan</div>
  </section>;
}
