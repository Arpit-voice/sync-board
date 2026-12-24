# Sync-Board

A polished, local-first collaborative whiteboard built as an expanded implementation of the 100xDevs Excalidraw lecture project.

## Features

- Rectangle, ellipse, and freehand drawing tools
- Infinite canvas with pan and cursor-centred zoom
- Undo / redo history and keyboard shortcuts
- Live synchronization across browser tabs with `BroadcastChannel`
- Persistent local board state with `localStorage`
- PNG and JSON export, share-link copy, responsive interface

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Open the same address in a second tab to see changes synchronize in real time.

## Roadmap

For server-backed rooms, replace the browser channel/local storage adapter with WebSocket events and a database persistence layer—the canvas shape format is deliberately serializable.
