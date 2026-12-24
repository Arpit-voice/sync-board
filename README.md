# Sync-Board

A collaborative whiteboard inspired by the 100xDevs Excalidraw project. Draw together in a room by sharing its link.

## Features

- Real-time room synchronization over Socket.IO, with reconnect and room isolation
- Rounded rectangles, diamonds, ellipses, lines, arrows, freehand drawing, editable text and an object eraser
- Select shapes to change stroke, fill and width; double-click text to edit
- Canvas colors and an optional grid, saved on each device, plus pan and zoom
- Undo/redo, PNG and JSON export
- Optional PostgreSQL storage for boards across server restarts

## Run locally

Requires Node.js 20.9 or newer.

```sh
npm ci
npm run build
npm start
```

Visit `http://localhost:3000`. A new room is created automatically. Share the full URL with others to collaborate. Everyone with the URL can view and edit the room; do not use it for sensitive information. The server must be reachable by your collaborators.

Set `DATABASE_URL` to a PostgreSQL connection string to persist rooms. Without it, rooms exist only in server memory and are lost on restart.

## Deployment

Deploy as a Node web service with `npm ci && npm run build` as the build command and `npm start` as the start command. Configure `DATABASE_URL` for persistence. The service must support WebSockets and a single server instance; the in-memory room cache is not coordinated across instances. Room links grant edit access, and there is no account system or access control.

Inspired by [100xDevs' course repository](https://github.com/100xdevs-cohort-3/week-22-excelidraw), [Excalidraw](https://github.com/excalidraw/excalidraw), and [prakhar362's clone](https://github.com/prakhar362/excalidraw-clone).
