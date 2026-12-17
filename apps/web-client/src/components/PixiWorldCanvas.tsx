'use client';

import React, { useEffect, useRef } from 'react';
import type { VerseWorldDSL } from '@verseloom/verse-dsl';
import type { WorldSnapshot } from '@/lib/api';

export interface RemotePeer {
  id: string;
  name: string;
  color: string;
  x: number;
  y: number;
}

export type CanvasViewMode = '2d' | '2.5d';

interface PixiWorldCanvasProps {
  world: VerseWorldDSL;
  snapshot: WorldSnapshot;
  selectedNpcId: string | null;
  remotePeers: RemotePeer[];
  viewMode: CanvasViewMode;
  onSelectNpc: (npcId: string) => void;
  onInteractTarget: (targetId: string) => void;
  onMoveStep: (dx: number, dy: number) => void;
}

function hexToNum(hex: string, fallback = 0x38bdf8): number {
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return Number.isNaN(n) ? fallback : n;
}

function shadeColor(color: number, factor: number): number {
  const r = Math.min(255, Math.max(0, Math.round(((color >> 16) & 0xff) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((color >> 8) & 0xff) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((color & 0xff) * factor)));
  return (r << 16) | (g << 8) | b;
}

/**
 * Tier 1 Zero-Friction Runtime: Hardware-accelerated PixiJS v8 Renderer.
 * Supports live 2D Top-Down <-> 2.5D Diamond Isometric switching, procedural pixel-art sprites,
 * dynamic lighting/flames, cast shadows, and style-matched atmospheric particles at 60 FPS.
 */
export function PixiWorldCanvas({
  world,
  snapshot,
  selectedNpcId,
  remotePeers,
  viewMode,
  onSelectNpc,
  onInteractTarget,
  onMoveStep,
}: PixiWorldCanvasProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef({ world, snapshot, selectedNpcId, remotePeers, viewMode });
  const callbacksRef = useRef({ onSelectNpc, onInteractTarget, onMoveStep });

  stateRef.current = { world, snapshot, selectedNpcId, remotePeers, viewMode };
  callbacksRef.current = { onSelectNpc, onInteractTarget, onMoveStep };

  useEffect(() => {
    let destroyed = false;
    let cleanupApp: (() => void) | null = null;

    async function bootPixi() {
      const PIXI = await import('pixi.js');
      if (destroyed || !hostRef.current) return;

      const tile = 44;
      const mapW = world.world.map.width;
      const mapH = world.world.map.height;
      const canvasW = mapW * tile;
      const canvasH = mapH * tile;

      // Isometric projection constants scaled to fit neatly inside canvasW x canvasH
      const isoTileW = Math.floor(canvasW / ((mapW + mapH) * 0.56));
      const isoTileH = Math.floor(isoTileW * 0.5);
      const isoOriginX = canvasW * 0.44;
      const isoOriginY = 76;

      const toScreen = (tx: number, ty: number, mode: CanvasViewMode): { x: number; y: number } => {
        if (mode === '2.5d') {
          return {
            x: isoOriginX + (tx - ty) * (isoTileW * 0.5),
            y: isoOriginY + (tx + ty) * (isoTileH * 0.5),
          };
        }
        return {
          x: tx * tile + tile * 0.5,
          y: ty * tile + tile * 0.5,
        };
      };

      const fromScreen = (sx: number, sy: number, mode: CanvasViewMode): { tx: number; ty: number } => {
        if (mode === '2.5d') {
          const dx = sx - isoOriginX;
          const dy = sy - isoOriginY;
          const halfW = isoTileW * 0.5;
          const halfH = isoTileH * 0.5;
          const tx = Math.floor((dx / halfW + dy / halfH) * 0.5);
          const ty = Math.floor((dy / halfH - dx / halfW) * 0.5);
          return { tx, ty };
        }
        return {
          tx: Math.floor(sx / tile),
          ty: Math.floor(sy / tile),
        };
      };

      const app = new PIXI.Application();
      await app.init({
        width: canvasW,
        height: canvasH,
        backgroundColor: hexToNum(world.world.map.ambientColor, 0x0b0f1c),
        antialias: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      });

      if (destroyed || !hostRef.current) {
        app.destroy(true);
        return;
      }

      hostRef.current.innerHTML = '';
      app.canvas.style.width = '100%';
      app.canvas.style.height = 'auto';
      app.canvas.style.display = 'block';
      app.canvas.style.cursor = 'pointer';
      hostRef.current.appendChild(app.canvas);

      const mapLayer = new PIXI.Container();
      const dynamicLayer = new PIXI.Container();
      const fxLayer = new PIXI.Container();
      app.stage.addChild(mapLayer, dynamicLayer, fxLayer);

      const floorCol = hexToNum(world.world.map.floorColor, 0x1f2937);
      const wallCol = hexToNum(world.world.map.wallColor, 0x0f172a);
      const accentCol = hexToNum(world.world.map.accentColor, 0x38bdf8);

      const mapGfx = new PIXI.Graphics();
      mapLayer.addChild(mapGfx);

      const drawStaticMap = (mode: CanvasViewMode) => {
        mapGfx.clear();
        const grid = stateRef.current.world.world.map.grid;
        const wallH = 22;

        for (let y = 0; y < grid.length; y++) {
          for (let x = 0; x < grid[y].length; x++) {
            const ch = grid[y][x];
            if (mode === '2d') {
              const px = x * tile;
              const py = y * tile;
              if (ch === '#') {
                mapGfx.rect(px, py, tile, tile).fill(wallCol);
                mapGfx.rect(px + 3, py + 3, tile - 6, tile - 12).fill(shadeColor(wallCol, 1.35));
                mapGfx.rect(px + 3, py + 3, tile - 6, 3).fill({ color: accentCol, alpha: 0.22 });
                mapGfx.rect(px, py, tile, tile).stroke({ color: 0xffffff, alpha: 0.05, width: 1 });
              } else if (ch === ',') {
                mapGfx.rect(px, py, tile, tile).fill(floorCol);
                mapGfx.rect(px + 3, py + 3, tile - 6, tile - 6).fill({ color: accentCol, alpha: 0.16 });
                mapGfx.rect(px, py, tile, tile).stroke({ color: accentCol, alpha: 0.14, width: 1 });
              } else {
                const checker = (x + y) % 2 === 0 ? floorCol : shadeColor(floorCol, 0.94);
                mapGfx.rect(px, py, tile, tile).fill(checker);
                mapGfx.rect(px, py, tile, tile).stroke({ color: 0xffffff, alpha: 0.04, width: 1 });
              }
            } else {
              // 2.5D Isometric Diamond Tile + Extruded 3D Wall Pillars
              const c = toScreen(x, y, '2.5d');
              const hw = isoTileW * 0.5;
              const hh = isoTileH * 0.5;
              const top = [c.x, c.y - hh, c.x + hw, c.y, c.x, c.y + hh, c.x - hw, c.y];

              if (ch === '#') {
                // Left face
                mapGfx
                  .poly([c.x - hw, c.y, c.x, c.y + hh, c.x, c.y + hh - wallH, c.x - hw, c.y - wallH])
                  .fill(shadeColor(wallCol, 0.85));
                // Right face
                mapGfx
                  .poly([c.x + hw, c.y, c.x, c.y + hh, c.x, c.y + hh - wallH, c.x + hw, c.y - wallH])
                  .fill(shadeColor(wallCol, 1.15));
                // Extruded roof cap
                mapGfx
                  .poly([
                    c.x,
                    c.y - hh - wallH,
                    c.x + hw,
                    c.y - wallH,
                    c.x,
                    c.y + hh - wallH,
                    c.x - hw,
                    c.y - wallH,
                  ])
                  .fill(shadeColor(wallCol, 1.45))
                  .stroke({ color: accentCol, alpha: 0.25, width: 1 });
              } else {
                const fill =
                  ch === ','
                    ? shadeColor(floorCol, 1.25)
                    : (x + y) % 2 === 0
                    ? floorCol
                    : shadeColor(floorCol, 0.93);
                mapGfx.poly(top).fill(fill).stroke({ color: ch === ',' ? accentCol : 0xffffff, alpha: ch === ',' ? 0.26 : 0.06, width: 1 });
              }
            }
          }
        }
      };

      let renderedMode: CanvasViewMode = stateRef.current.viewMode;
      drawStaticMap(renderedMode);

      // Style-aware atmospheric particles
      const particles = Array.from({ length: 34 }, (_, i) => ({
        x: (i * 73) % canvasW,
        y: (i * 47) % canvasH,
        vx: world.world.style === 'retro_dalat_1990' || world.world.style === 'watercolor_noir' ? -0.9 : 0.15,
        vy:
          world.world.style === 'retro_dalat_1990' || world.world.style === 'watercolor_noir'
            ? 3.4 + (i % 4) * 0.6
            : 0.45 + (i % 5) * 0.2,
        r: 1.2 + (i % 3) * 0.6,
      }));
      const particleGfx = new PIXI.Graphics();
      fxLayer.addChild(particleGfx);

      // Click picking (supports both 2D & 2.5D Iso coordinates!)
      app.canvas.addEventListener('click', (ev) => {
        const rect = app.canvas.getBoundingClientRect();
        const sx = ((ev.clientX - rect.left) / rect.width) * canvasW;
        const sy = ((ev.clientY - rect.top) / rect.height) * canvasH;
        const cur = stateRef.current;
        const { tx, ty } = fromScreen(sx, sy, cur.viewMode);

        const clickedNpc = Object.values(cur.snapshot.npcs).find(
          (n) => n.position.x === tx && n.position.y === ty
        );
        if (clickedNpc) {
          callbacksRef.current.onSelectNpc(clickedNpc.id);
          return;
        }
        const clickedProp = cur.world.world.map.props.find(
          (p) => p.position.x === tx && p.position.y === ty
        );
        if (clickedProp) {
          callbacksRef.current.onInteractTarget(clickedProp.id);
          return;
        }
        const clickedDoor = Object.values(cur.snapshot.doors).find(
          (d) => d.position.x === tx && d.position.y === ty
        );
        if (clickedDoor) {
          callbacksRef.current.onInteractTarget(clickedDoor.id);
          return;
        }

        const dx = tx - cur.snapshot.player.position.x;
        const dy = ty - cur.snapshot.player.position.y;
        if (Math.abs(dx) + Math.abs(dy) > 0) {
          if (Math.abs(dx) >= Math.abs(dy)) {
            callbacksRef.current.onMoveStep(Math.sign(dx), 0);
          } else {
            callbacksRef.current.onMoveStep(0, Math.sign(dy));
          }
        }
      });

      const entityGfx = new PIXI.Graphics();
      const labelContainer = new PIXI.Container();
      dynamicLayer.addChild(entityGfx, labelContainer);

      const labelStyle = new PIXI.TextStyle({
        fontFamily: 'system-ui, sans-serif',
        fontSize: 10,
        fontWeight: '700',
        fill: '#f8fafc',
        stroke: { color: '#05070e', width: 3 },
      });

      const labelPool = new Map<string, InstanceType<typeof PIXI.Text>>();
      const getLabel = (key: string, text: string) => {
        let t = labelPool.get(key);
        if (!t) {
          t = new PIXI.Text({ text, style: labelStyle });
          t.anchor.set(0.5, 1);
          labelContainer.addChild(t);
          labelPool.set(key, t);
        } else if (t.text !== text) {
          t.text = text;
        }
        t.visible = true;
        return t;
      };

      // Procedural Pixel-Art Humanoid Sprite drawer (head, hat/hair, coat, shoulders, eyes, cast shadow)
      const drawPixelCharacter = (
        cx: number,
        cy: number,
        coatColor: number,
        alive: boolean,
        isPlayer: boolean,
        bobOffset: number,
        selected: boolean
      ) => {
        // Soft ground shadow
        entityGfx.ellipse(cx, cy + 10, 12, 5).fill({ color: 0x000000, alpha: 0.42 });

        if (selected) {
          entityGfx.ellipse(cx, cy + 8, 17, 9).stroke({ color: 0xffffff, alpha: 0.9, width: 2 });
        }

        if (isPlayer) {
          // Warm lantern aura around player
          entityGfx.circle(cx, cy, 24 + bobOffset).fill({ color: 0x38bdf8, alpha: 0.14 });
        }

        const y = cy + bobOffset;
        const bodyCol = alive ? coatColor : 0x475569;
        const skinCol = alive ? 0xfde68a : 0x94a3b8;

        // Boots
        entityGfx.rect(cx - 6, y + 6, 4, 4).fill(0x0f172a);
        entityGfx.rect(cx + 2, y + 6, 4, 4).fill(0x0f172a);
        // Coat / torso (pixel blocks)
        entityGfx.roundRect(cx - 8, y - 4, 16, 11, 2).fill(bodyCol);
        entityGfx.rect(cx - 3, y - 3, 6, 9).fill(shadeColor(bodyCol, 1.25));
        // Head
        entityGfx.roundRect(cx - 6, y - 14, 12, 10, 3).fill(skinCol);
        // Hair / Hat brim
        entityGfx.rect(cx - 7, y - 16, 14, 4).fill(isPlayer ? 0x0284c7 : shadeColor(bodyCol, 0.7));
        if (isPlayer) {
          entityGfx.rect(cx - 5, y - 19, 10, 3).fill(0x38bdf8);
        }
        // Eyes
        if (alive) {
          entityGfx.rect(cx - 3, y - 10, 2, 2).fill(0x0f172a);
          entityGfx.rect(cx + 1, y - 10, 2, 2).fill(0x0f172a);
        } else {
          // Dead X eyes
          entityGfx.moveTo(cx - 4, y - 11).lineTo(cx - 1, y - 8).stroke({ color: 0xf43f5e, width: 1.5 });
          entityGfx.moveTo(cx + 1, y - 11).lineTo(cx + 4, y - 8).stroke({ color: 0xf43f5e, width: 1.5 });
        }
      };

      const drawPropSprite = (cx: number, cy: number, kind: string, tick: number) => {
        entityGfx.ellipse(cx, cy + 10, 14, 6).fill({ color: 0x000000, alpha: 0.35 });
        if (kind === 'fireplace') {
          entityGfx.roundRect(cx - 13, cy - 10, 26, 20, 4).fill(0x3f2e26).stroke({ color: 0x78350f, width: 2 });
          const flick = Math.sin(tick * 7) * 2.5;
          entityGfx.circle(cx, cy + 1, 16 + flick).fill({ color: 0xf97316, alpha: 0.16 });
          entityGfx.poly([cx - 6, cy + 6, cx, cy - 6 - flick, cx + 6, cy + 6]).fill(0xf97316);
          entityGfx.poly([cx - 3, cy + 6, cx, cy - 1 - flick * 0.5, cx + 3, cy + 6]).fill(0xfef08a);
        } else if (kind === 'terminal') {
          entityGfx.roundRect(cx - 12, cy - 12, 24, 22, 4).fill(0x0f172a).stroke({ color: accentCol, width: 2 });
          entityGfx.rect(cx - 8, cy - 8, 16, 10).fill({ color: accentCol, alpha: 0.3 + Math.sin(tick * 4) * 0.12 });
          entityGfx.rect(cx - 6, cy - 5, 12, 2).fill(accentCol);
          entityGfx.rect(cx - 6, cy - 1, 8, 2).fill(0xffffff);
        } else if (kind === 'portal') {
          const r = 13 + Math.sin(tick * 3.5) * 2;
          entityGfx.circle(cx, cy, r + 4).fill({ color: 0x22d3ee, alpha: 0.2 });
          entityGfx.circle(cx, cy, r).stroke({ color: 0x38bdf8, width: 2.5 });
          entityGfx.circle(cx, cy, r * 0.55).fill({ color: 0xa855f7, alpha: 0.7 });
        } else if (kind === 'cryopod') {
          entityGfx.roundRect(cx - 10, cy - 14, 20, 26, 8).fill(0x0c4a6e).stroke({ color: 0x38bdf8, width: 2 });
          entityGfx.roundRect(cx - 6, cy - 10, 12, 18, 5).fill({ color: 0x7dd3fc, alpha: 0.35 + Math.sin(tick * 3) * 0.1 });
        } else {
          // counter / table / altar
          entityGfx.roundRect(cx - 14, cy - 9, 28, 18, 4).fill(shadeColor(accentCol, 0.45)).stroke({ color: accentCol, width: 1.8 });
          entityGfx.rect(cx - 10, cy - 5, 20, 4).fill({ color: 0xffffff, alpha: 0.18 });
        }
      };

      let tick = 0;
      app.ticker.add(() => {
        tick += 0.06;
        const { world: w, snapshot: snap, selectedNpcId: selNpc, remotePeers: peers, viewMode: mode } = stateRef.current;

        if (mode !== renderedMode) {
          renderedMode = mode;
          drawStaticMap(mode);
        }

        entityGfx.clear();
        for (const t of labelPool.values()) t.visible = false;

        // Build unified depth-sorted draw queue (critical for clean 2.5D isometric overlap!)
        type DrawItem = { depth: number; draw: () => void };
        const queue: DrawItem[] = [];

        // 1. Doors
        for (const door of Object.values(snap.doors)) {
          queue.push({
            depth: door.position.x + door.position.y - 0.2,
            draw: () => {
              const p = toScreen(door.position.x, door.position.y, mode);
              const col = door.locked ? 0xf43f5e : 0x34d399;
              entityGfx.roundRect(p.x - 14, p.y - 16, 28, 28, 5).fill({ color: col, alpha: door.locked ? 0.55 : 0.22 });
              entityGfx.roundRect(p.x - 14, p.y - 16, 28, 28, 5).stroke({ color: col, width: 2 });
              if (door.locked) {
                entityGfx.rect(p.x - 4, p.y - 4, 8, 7).fill(0xfef08a);
              }
              const lbl = getLabel(`door_${door.id}`, door.locked ? 'LOCKED' : 'OPEN');
              lbl.position.set(p.x, p.y - 18);
            },
          });
        }

        // 2. Props
        for (const prop of w.world.map.props) {
          queue.push({
            depth: prop.position.x + prop.position.y,
            draw: () => {
              const p = toScreen(prop.position.x, prop.position.y, mode);
              drawPropSprite(p.x, p.y, prop.kind, tick);
              const lbl = getLabel(`prop_${prop.id}`, prop.name.slice(0, 14));
              lbl.position.set(p.x, p.y - 18);
            },
          });
        }

        // 3. Collectible World Items
        const bob = Math.sin(tick * 2.4) * 3;
        for (const item of Object.values(snap.worldItems)) {
          if (item.pickedUp) continue;
          queue.push({
            depth: item.position.x + item.position.y + 0.05,
            draw: () => {
              const p = toScreen(item.position.x, item.position.y, mode);
              entityGfx.circle(p.x, p.y + bob, 11).fill({ color: 0xfbbf24, alpha: 0.22 });
              entityGfx
                .poly([p.x, p.y - 7 + bob, p.x + 7, p.y + bob, p.x, p.y + 7 + bob, p.x - 7, p.y + bob])
                .fill(0xfbbf24)
                .stroke({ color: 0xffffff, width: 1.2 });
              const lbl = getLabel(`item_${item.id}`, item.name.slice(0, 14));
              lbl.position.set(p.x, p.y - 12 + bob);
            },
          });
        }

        // 4. NPCs
        for (const npc of Object.values(snap.npcs)) {
          queue.push({
            depth: npc.position.x + npc.position.y + 0.1,
            draw: () => {
              const def = w.npcs.find((n) => n.id === npc.id);
              const col = hexToNum(def?.accentColor ?? '#38bdf8');
              const p = toScreen(npc.position.x, npc.position.y, mode);
              const breath = npc.alive ? Math.sin(tick * 2 + npc.position.x) * 1.4 : 0;
              drawPixelCharacter(p.x, p.y, col, npc.alive, false, breath, selNpc === npc.id);
              const shortName = npc.name.split('(')[0].trim();
              const lbl = getLabel(`npc_${npc.id}`, npc.alive ? shortName : `✕ ${shortName}`);
              lbl.position.set(p.x, p.y - 20);
            },
          });
        }

        // 5. Remote Multiplayer Peers
        for (const peer of peers) {
          queue.push({
            depth: peer.x + peer.y + 0.15,
            draw: () => {
              const p = toScreen(peer.x, peer.y, mode);
              drawPixelCharacter(p.x, p.y, hexToNum(peer.color, 0xa78bfa), true, false, Math.sin(tick * 2.5) * 1.5, false);
              const lbl = getLabel(`peer_${peer.id}`, peer.name);
              lbl.position.set(p.x, p.y - 20);
            },
          });
        }

        // 6. Local Player
        queue.push({
          depth: snap.player.position.x + snap.player.position.y + 0.2,
          draw: () => {
            const p = toScreen(snap.player.position.x, snap.player.position.y, mode);
            drawPixelCharacter(p.x, p.y, 0x0ea5e9, true, true, Math.sin(tick * 3) * 1.6, false);
            const lbl = getLabel('player_self', 'BẠN');
            lbl.position.set(p.x, p.y - 22);
          },
        });

        queue.sort((a, b) => a.depth - b.depth);
        for (const item of queue) item.draw();

        // 7. Style-matched Atmospheric FX
        particleGfx.clear();
        const isRain = w.world.style === 'retro_dalat_1990' || w.world.style === 'watercolor_noir';
        for (const pt of particles) {
          pt.x = (pt.x + pt.vx + canvasW) % canvasW;
          pt.y = (pt.y + pt.vy) % canvasH;
          if (isRain) {
            particleGfx
              .moveTo(pt.x, pt.y)
              .lineTo(pt.x - 3, pt.y + 10)
              .stroke({ color: 0x93c5fd, alpha: 0.24, width: 1 });
          } else {
            particleGfx.circle(pt.x, pt.y, pt.r).fill({ color: accentCol, alpha: 0.3 });
          }
        }
      });

      cleanupApp = () => {
        app.destroy(true, { children: true });
      };
    }

    bootPixi();
    return () => {
      destroyed = true;
      cleanupApp?.();
    };
  }, [world.world.id, world.world.map.width, world.world.map.height, world.world.style, world.world.map.accentColor]);

  return (
    <div
      ref={hostRef}
      style={{ width: '100%', minHeight: 420, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      aria-label={`Bản đồ tương tác ${viewMode === '2.5d' ? '2.5D Isometric' : '2D Top-Down'} ${world.world.title}`}
    />
  );
}
