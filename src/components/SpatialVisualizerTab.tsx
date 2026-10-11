import {
  ArrowRight,
  Boxes,
  Edit3,
  ExternalLink,
  Globe,
  Layers,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Zap,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { ReviewRecord } from '../types/nlp.ts';

interface SingleVisualizerProps {
  id: string;
  type: 'url' | 'input';
  title: string;
  subtitle: string;
  badge: string;
  dataset: ReviewRecord[];
  productMetadata?: { url: string; domain: string; title?: string } | null;
  emptyTitle: string;
  emptyDesc: string;
  ctaText: string;
  ctaTab: string;
  onNavigate?: (tab: string) => void;
  accentColor: number;
  dustColor: number;
  heightClass?: string;
}

const Single3DVisualizer: React.FC<SingleVisualizerProps> = ({
  id,
  type,
  title,
  subtitle,
  badge,
  dataset,
  productMetadata,
  emptyTitle,
  emptyDesc,
  ctaText,
  ctaTab,
  onNavigate,
  accentColor,
  dustColor,
  heightClass = 'h-[480px]',
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [hoveredReview, setHoveredReview] = useState<ReviewRecord | null>(null);
  const [tooltipPos, setTooltipPos] = useState<{ x: number; y: number } | null>(null);
  const [activeSentimentFilter, setActiveSentimentFilter] = useState<'all' | 'positive' | 'neutral' | 'negative'>('all');
  const [autoRotate, setAutoRotate] = useState<boolean>(true);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const nodesGroupRef = useRef<THREE.Group | null>(null);
  const animFrameIdRef = useRef<number | null>(null);

  const isDraggingRef = useRef(false);
  const previousMousePositionRef = useRef({ x: 0, y: 0 });
  const raycasterRef = useRef(new THREE.Raycaster());
  const mouseRef = useRef(new THREE.Vector2(-1000, -1000));
  const meshesMapRef = useRef<Map<THREE.Mesh, ReviewRecord>>(new Map());

  // Filter dataset by selected sentiment
  const filteredDataset = useMemo(() => {
    return dataset.filter((d) => {
      if (activeSentimentFilter === 'all') return true;
      return d.sentiment === activeSentimentFilter;
    });
  }, [dataset, activeSentimentFilter]);

  // Counts for pill filters
  const posCount = useMemo(() => dataset.filter((r) => r.sentiment === 'positive').length, [dataset]);
  const neuCount = useMemo(() => dataset.filter((r) => r.sentiment === 'neutral').length, [dataset]);
  const negCount = useMemo(() => dataset.filter((r) => r.sentiment === 'negative').length, [dataset]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth;
    const height = container.clientHeight || 480;

    // 1. Scene & Fog
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090d16);
    scene.fog = new THREE.FogExp2(0x090d16, 0.0035);
    sceneRef.current = scene;

    // 2. Camera
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.1, 1000);
    camera.position.set(0, 0, 160);
    cameraRef.current = camera;

    // 3. WebGL Renderer
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    container.replaceChildren(renderer.domElement);
    rendererRef.current = renderer;

    // 4. Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.7);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(accentColor, 1.8);
    keyLight.position.set(100, 120, 80);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6366f1, 1.5);
    rimLight.position.set(-100, -80, -60);
    scene.add(rimLight);

    // 5. Starfield Dust Cloud
    const dustGeometry = new THREE.BufferGeometry();
    const dustCount = 600;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount * 3; i += 3) {
      dustPositions[i] = (Math.random() - 0.5) * 350;
      dustPositions[i + 1] = (Math.random() - 0.5) * 350;
      dustPositions[i + 2] = (Math.random() - 0.5) * 350;
    }
    dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    const dustMaterial = new THREE.PointsMaterial({
      color: dustColor,
      size: 1.2,
      transparent: true,
      opacity: 0.5,
    });
    const dustParticles = new THREE.Points(dustGeometry, dustMaterial);
    scene.add(dustParticles);

    // 6. Nodes Group
    const nodesGroup = new THREE.Group();
    scene.add(nodesGroup);
    nodesGroupRef.current = nodesGroup;

    // Wireframe Guide Lat/Long Sphere
    const sphereWireGeo = new THREE.SphereGeometry(65, 18, 14);
    const sphereWireMat = new THREE.MeshBasicMaterial({
      color: type === 'url' ? 0x0f766e : 0x312e81,
      wireframe: true,
      transparent: true,
      opacity: 0.25,
    });
    const sphereWireMesh = new THREE.Mesh(sphereWireGeo, sphereWireMat);
    nodesGroup.add(sphereWireMesh);

    // Inner core orb
    const coreGeo = new THREE.SphereGeometry(12, 16, 16);
    const coreMat = new THREE.MeshBasicMaterial({
      color: type === 'url' ? 0x059669 : 0x4f46e5,
      wireframe: true,
      transparent: true,
      opacity: 0.15,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    nodesGroup.add(coreMesh);

    // Populate Nodes
    meshesMapRef.current.clear();
    const sphereRadius = 65;

    filteredDataset.forEach((review, index) => {
      const phi = Math.acos(-1 + (2 * index) / Math.max(1, filteredDataset.length));
      const theta = Math.sqrt(filteredDataset.length * Math.PI) * phi;

      let r = sphereRadius;
      if (review.sentiment === 'positive') r += 7;
      if (review.sentiment === 'negative') r -= 7;

      const x = r * Math.sin(phi) * Math.cos(theta);
      const y = r * Math.sin(phi) * Math.sin(theta);
      const z = r * Math.cos(phi);

      const nodeRadius = 3.0;
      const nodeGeo = new THREE.SphereGeometry(nodeRadius, 16, 16);

      let nodeColor = 0x6366f1; // neutral indigo
      if (review.sentiment === 'positive') nodeColor = 0x10b981; // emerald
      if (review.sentiment === 'negative') nodeColor = 0xf43f5e; // rose

      const nodeMat = new THREE.MeshStandardMaterial({
        color: nodeColor,
        roughness: 0.2,
        metalness: 0.5,
        emissive: nodeColor,
        emissiveIntensity: 0.35,
      });

      const mesh = new THREE.Mesh(nodeGeo, nodeMat);
      mesh.position.set(x, y, z);
      mesh.userData = { review, type };

      nodesGroup.add(mesh);
      meshesMapRef.current.set(mesh, review);
    });

    // 7. Mouse Events for Orbit Drag & Raycast
    const handleMouseDown = (e: MouseEvent) => {
      isDraggingRef.current = true;
      previousMousePositionRef.current = { x: e.clientX, y: e.clientY };
    };

    const handleMouseMove = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      const clientX = e.clientX - rect.left;
      const clientY = e.clientY - rect.top;

      mouseRef.current.x = (clientX / rect.width) * 2 - 1;
      mouseRef.current.y = -(clientY / rect.height) * 2 + 1;

      if (isDraggingRef.current && nodesGroupRef.current) {
        const deltaX = e.clientX - previousMousePositionRef.current.x;
        const deltaY = e.clientY - previousMousePositionRef.current.y;

        nodesGroupRef.current.rotation.y += deltaX * 0.006;
        nodesGroupRef.current.rotation.x += deltaY * 0.006;

        previousMousePositionRef.current = { x: e.clientX, y: e.clientY };
      }

      // Raycasting
      raycasterRef.current.setFromCamera(mouseRef.current, camera);
      const intersects = raycasterRef.current.intersectObjects(
        Array.from(meshesMapRef.current.keys())
      );

      if (intersects.length > 0) {
        const hitMesh = intersects[0].object as THREE.Mesh;
        const hitReview = meshesMapRef.current.get(hitMesh);
        if (hitReview) {
          setHoveredReview(hitReview);
          setTooltipPos({ x: e.clientX, y: e.clientY });
        }
      } else {
        setHoveredReview(null);
      }
    };

    const handleMouseUp = () => {
      isDraggingRef.current = false;
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!cameraRef.current) return;
      cameraRef.current.position.z = Math.max(
        70,
        Math.min(260, cameraRef.current.position.z + e.deltaY * 0.1)
      );
    };

    const dom = renderer.domElement;
    dom.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    dom.addEventListener('wheel', handleWheel, { passive: false });

    const handleResize = () => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const w = container.clientWidth;
      const h = container.clientHeight || 480;
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // 8. Render Loop
    const animate = () => {
      if (nodesGroupRef.current && autoRotate && !isDraggingRef.current) {
        nodesGroupRef.current.rotation.y += 0.003;
      }
      if (dustParticles) {
        dustParticles.rotation.y -= 0.0005;
      }

      renderer.render(scene, camera);
      animFrameIdRef.current = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      if (animFrameIdRef.current) {
        cancelAnimationFrame(animFrameIdRef.current);
      }
      dom.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      dom.removeEventListener('wheel', handleWheel);
      window.removeEventListener('resize', handleResize);
      renderer.dispose();
    };
  }, [filteredDataset.length, activeSentimentFilter, autoRotate, accentColor, dustColor, type]);

  const handleResetCamera = () => {
    if (cameraRef.current) cameraRef.current.position.set(0, 0, 160);
    if (nodesGroupRef.current) nodesGroupRef.current.rotation.set(0, 0, 0);
  };

  const isUrl = type === 'url';

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 space-y-4 shadow-xl">
      {/* Visualizer Card Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3.5">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-9 w-9 items-center justify-center rounded-xl border ${
              isUrl
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
            }`}
          >
            {isUrl ? <Globe className="h-5 w-5" /> : <Edit3 className="h-5 w-5" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-100">{title}</h3>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-mono font-bold border ${
                  isUrl
                    ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                    : 'bg-indigo-500/10 text-indigo-300 border-indigo-500/30'
                }`}
              >
                {badge}
              </span>
              <span className="rounded-full bg-slate-800 px-2 py-0.2 text-[10px] font-mono text-slate-300">
                {dataset.length} reviews
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>
          </div>
        </div>

        {/* Filters & Control Buttons */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* Sentiment Filter Tabs */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-1 border border-slate-800">
            <button
              onClick={() => setActiveSentimentFilter('all')}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                activeSentimentFilter === 'all'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              All ({dataset.length})
            </button>
            <button
              onClick={() => setActiveSentimentFilter('positive')}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                activeSentimentFilter === 'positive'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Pos ({posCount})
            </button>
            <button
              onClick={() => setActiveSentimentFilter('neutral')}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                activeSentimentFilter === 'neutral'
                  ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Neu ({neuCount})
            </button>
            <button
              onClick={() => setActiveSentimentFilter('negative')}
              className={`rounded px-2.5 py-1 font-medium transition-colors ${
                activeSentimentFilter === 'negative'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Neg ({negCount})
            </button>
          </div>

          {/* Orbit and Reset */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setAutoRotate(!autoRotate)}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                autoRotate
                  ? isUrl
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
            >
              <RefreshCw className={`h-3 w-3 ${autoRotate ? 'animate-spin' : ''}`} />
              <span>{autoRotate ? 'Orbiting' : 'Paused'}</span>
            </button>

            <button
              onClick={handleResetCamera}
              className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors"
              title="Reset camera zoom and angle"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3D Viewport Box */}
      <div className={`relative ${heightClass} w-full rounded-xl border border-slate-800/80 bg-[#090d16] overflow-hidden shadow-2xl`}>
        {/* Three.js Canvas container */}
        <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />

        {/* EMPTY STATE OVERLAY (if dataset is empty) */}
        {dataset.length === 0 && (
          <div className="absolute inset-0 z-30 flex items-center justify-center p-6 bg-slate-950/75 backdrop-blur-sm pointer-events-auto">
            <div className="max-w-md rounded-2xl border border-slate-800 bg-slate-900/95 p-6 text-center space-y-3.5 shadow-2xl">
              <div
                className={`flex h-12 w-12 items-center justify-center rounded-xl border mx-auto ${
                  isUrl
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                    : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
                }`}
              >
                {isUrl ? <Globe className="h-6 w-6" /> : <Edit3 className="h-6 w-6" />}
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-100">{emptyTitle}</h4>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">{emptyDesc}</p>
              </div>
              {onNavigate && (
                <div className="pt-1">
                  <button
                    onClick={() => onNavigate(ctaTab)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold text-slate-950 transition-colors shadow-sm ${
                      isUrl ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-indigo-500 hover:bg-indigo-400 text-white'
                    }`}
                  >
                    <span>{ctaText}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* HUD Info Badge: Top Left */}
        <div className="absolute top-3 left-3 z-10 flex flex-col gap-1.5 rounded-xl border border-slate-800/80 bg-slate-950/85 p-3 backdrop-blur-md text-xs text-slate-300 pointer-events-auto max-w-xs shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 font-mono">
            <span className="font-semibold text-slate-200">
              {isUrl ? '🌐 URL Latent Space' : '✍️ Input Latent Space'}
            </span>
            <span className="text-[10px] text-slate-400">{filteredDataset.length} Active Nodes</span>
          </div>

          {isUrl && productMetadata && (
            <div className="text-[11px] font-mono text-emerald-400 truncate">
              {productMetadata.domain || 'Scraped E-commerce'}
            </div>
          )}

          <div className="text-[10px] font-mono text-slate-400">
            Drag to Rotate · Wheel to Zoom
          </div>

          <div className="flex items-center gap-3 pt-1 border-t border-slate-800/80 text-[10px] font-mono">
            <span className="flex items-center gap-1 text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Positive
            </span>
            <span className="flex items-center gap-1 text-indigo-400">
              <span className="h-2 w-2 rounded-full bg-indigo-400" />
              Neutral
            </span>
            <span className="flex items-center gap-1 text-rose-400">
              <span className="h-2 w-2 rounded-full bg-rose-400" />
              Negative
            </span>
          </div>
        </div>

        {/* Hover Tooltip */}
        {hoveredReview && tooltipPos && (
          <div
            className="fixed z-50 max-w-sm rounded-xl border border-slate-700 bg-slate-950/95 p-3.5 shadow-2xl backdrop-blur-md pointer-events-none transform -translate-x-1/2 -translate-y-full mb-3"
            style={{ left: `${tooltipPos.x}px`, top: `${tooltipPos.y - 12}px` }}
          >
            <div className="flex items-center justify-between text-[11px] font-mono border-b border-slate-800 pb-1 mb-1.5">
              <span className="font-semibold text-slate-300 truncate max-w-[140px]">
                {hoveredReview.authorName}
              </span>
              <span
                className={`font-semibold capitalize ${
                  hoveredReview.sentiment === 'positive'
                    ? 'text-emerald-400'
                    : hoveredReview.sentiment === 'negative'
                    ? 'text-rose-400'
                    : 'text-indigo-400'
                }`}
              >
                {hoveredReview.sentiment} ({(hoveredReview.confidence * 100).toFixed(0)}%)
              </span>
            </div>

            <p className="text-xs text-slate-200 leading-relaxed font-normal">
              "{hoveredReview.text}"
            </p>

            <div className="mt-2 pt-1 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500 font-mono">
              <span>{isUrl ? '🌐 Product URL Review' : '✍️ Live/Batch Review'}</span>
              <span className="text-amber-400">{'★'.repeat(hoveredReview.rating || 5)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

interface SpatialVisualizerTabProps {
  urlDataset?: ReviewRecord[];
  inputDataset?: ReviewRecord[];
  initialSource?: 'url' | 'input' | 'stacked';
  productMetadata?: { url: string; domain: string; title?: string } | null;
  onNavigate?: (tab: string) => void;
}

export const SpatialVisualizerTab: React.FC<SpatialVisualizerTabProps> = ({
  urlDataset = [],
  inputDataset = [],
  initialSource,
  productMetadata,
  onNavigate,
}) => {
  // Layout mode: 'stacked' (one below other, default), 'url' (URL only), 'input' (Input only)
  const [layoutMode, setLayoutMode] = useState<'stacked' | 'url' | 'input'>(() => {
    if (initialSource === 'url') return 'url';
    if (initialSource === 'input') return 'input';
    return 'stacked';
  });

  useEffect(() => {
    if (initialSource === 'url') setLayoutMode('url');
    else if (initialSource === 'input') setLayoutMode('input');
  }, [initialSource]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-6">
      {/* Top Header & Layout Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-5">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-100 flex items-center gap-2">
            <Boxes className="h-5 w-5 text-indigo-400" />
            <span>3D Sentiment Spatial Visualizer</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Interactive 3D particle embedding galaxies for Real Product URL reviews and Manual & Batch input feedback
          </p>
        </div>

        {/* Layout Switcher (Stacked vs 3D URL vs 3D Input) */}
        <div className="flex items-center gap-1 rounded-xl bg-slate-900/90 p-1 border border-slate-800 shadow-md text-xs font-medium">
          <button
            onClick={() => setLayoutMode('stacked')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-all ${
              layoutMode === 'stacked'
                ? 'bg-emerald-500/20 text-emerald-300 font-semibold border border-emerald-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="h-3.5 w-3.5 text-emerald-400" />
            <span>Stacked (URL &amp; Input)</span>
          </button>

          <button
            onClick={() => setLayoutMode('url')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-all ${
              layoutMode === 'url'
                ? 'bg-emerald-500/20 text-emerald-300 font-semibold border border-emerald-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Globe className="h-3.5 w-3.5 text-emerald-400" />
            <span>3D URL ({urlDataset.length})</span>
          </button>

          <button
            onClick={() => setLayoutMode('input')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-all ${
              layoutMode === 'input'
                ? 'bg-indigo-500/20 text-indigo-300 font-semibold border border-indigo-500/40 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Edit3 className="h-3.5 w-3.5 text-indigo-400" />
            <span>3D Input ({inputDataset.length})</span>
          </button>
        </div>
      </div>

      {/* Visualizers Area: Stacked One Below Other */}
      <div className="space-y-6">
        {/* 1. TOP VISUALIZER: Real Product URL Reviews */}
        {(layoutMode === 'stacked' || layoutMode === 'url') && (
          <Single3DVisualizer
            id="url-visualizer"
            type="url"
            title="1. 3D Product URL Sentiment Galaxy"
            subtitle={`Projecting real customer feedback extracted from ${productMetadata?.domain || 'product URL'} into 3D spherical latent space`}
            badge="Product URL Source"
            dataset={urlDataset}
            productMetadata={productMetadata}
            emptyTitle="Product URL 3D Visualizer Awaiting Scraped Data"
            emptyDesc="No product URL reviews have been extracted yet. Enter an e-commerce product URL in the Product URL tab to project live 3D nodes."
            ctaText="Extract from Product URL"
            ctaTab="url"
            onNavigate={onNavigate}
            accentColor={0x10b981}
            dustColor={0x065f46}
            heightClass={layoutMode === 'url' ? 'h-[620px]' : 'h-[500px]'}
          />
        )}

        {/* 2. BOTTOM VISUALIZER (Directly Below Top Visualizer): Manual & Batch Input Reviews */}
        {(layoutMode === 'stacked' || layoutMode === 'input') && (
          <Single3DVisualizer
            id="input-visualizer"
            type="input"
            title="2. 3D Manual & Batch Input Sentiment Galaxy"
            subtitle="Projecting user feedback submitted via Live Studio and Batch CSV analysis into 3D spherical latent space"
            badge="Manual & Batch Source"
            dataset={inputDataset}
            productMetadata={null}
            emptyTitle="Manual & Batch 3D Visualizer Awaiting Input"
            emptyDesc="No user reviews entered yet. Test individual phrases in Live Studio or upload a CSV in Batch Analysis to project 3D nodes."
            ctaText="Open Live Studio"
            ctaTab="live"
            onNavigate={onNavigate}
            accentColor={0x818cf8}
            dustColor={0x312e81}
            heightClass={layoutMode === 'input' ? 'h-[620px]' : 'h-[500px]'}
          />
        )}
      </div>
    </div>
  );
};
