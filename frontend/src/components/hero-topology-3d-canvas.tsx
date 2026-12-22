"use client";

import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useFrame } from "@react-three/fiber";

export type TopologyTier = "stream" | "segment" | "warehouse";

interface Props {
  activeTier: TopologyTier;
  pointerRef: React.RefObject<{ x: number; y: number }>;
  scrollProgressRef: React.RefObject<number>;
  onContextLost?: () => void;
}

const STREAM_COUNT = 44;
const COHORT_COUNT = 24;
const ARC_COUNT = 6;

function TopologyScene({
  activeTier,
  pointerRef,
  scrollProgressRef,
}: Omit<Props, "onContextLost">) {
  const rootRef = useRef<THREE.Group>(null);
  const streamMeshRef = useRef<THREE.InstancedMesh>(null);
  const cohortMeshRef = useRef<THREE.InstancedMesh>(null);
  const pulseMeshRef = useRef<THREE.InstancedMesh>(null);
  const coreWireRef = useRef<THREE.Mesh>(null);

  const coreMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const strataMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const arcMatRef = useRef<THREE.LineBasicMaterial>(null);

  const coreGeoRef = useRef<THREE.IcosahedronGeometry>(null);
  const ringGeoRef = useRef<THREE.TorusGeometry>(null);
  const streamGeoRef = useRef<THREE.SphereGeometry>(null);
  const streamMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const cohortGeoRef = useRef<THREE.SphereGeometry>(null);
  const cohortMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const pulseGeoRef = useRef<THREE.SphereGeometry>(null);
  const pulseMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const dummyRef = useRef(new THREE.Object3D());

  const streamSeeds = useMemo(
    () =>
      Array.from({ length: STREAM_COUNT }, (_, i) => {
        const angle = (i / STREAM_COUNT) * Math.PI * 2;
        const radius = 2.05 + (i % 3) * 0.22;
        const speed = 0.28 + (i % 5) * 0.045;
        const yOffset = Math.sin(i * 1.7) * 0.18;
        const scale = i % 4 === 0 ? 1.25 : 0.85;
        return { angle, radius, speed, yOffset, scale };
      }),
    []
  );

  const cohortSeeds = useMemo(
    () =>
      Array.from({ length: COHORT_COUNT }, (_, i) => {
        const phi = Math.acos(1 - (2 * (i + 0.5)) / COHORT_COUNT);
        const theta = Math.PI * (1 + Math.sqrt(5)) * i;
        const r = 0.78 + (i % 3) * 0.09;
        return {
          x: r * Math.sin(phi) * Math.cos(theta),
          y: r * Math.cos(phi),
          z: r * Math.sin(phi) * Math.sin(theta),
          phase: i * 0.5,
        };
      }),
    []
  );

  const { strataGeos, arcCurves, arcGeos } = useMemo(() => {
    const stGeos = [
      new THREE.CylinderGeometry(1.5, 1.5, 0.032, 8),
      new THREE.CylinderGeometry(1.22, 1.22, 0.032, 8),
      new THREE.CylinderGeometry(0.94, 0.94, 0.032, 8),
    ];
    const curves: THREE.CatmullRomCurve3[] = [];
    const aGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < ARC_COUNT; i++) {
      const a = (i / ARC_COUNT) * Math.PI * 2;
      const top = new THREE.Vector3(Math.cos(a) * 0.85, -0.55, Math.sin(a) * 0.85);
      const mid = new THREE.Vector3(Math.cos(a) * 1.15, -1.05, Math.sin(a) * 1.15);
      const bot = new THREE.Vector3(Math.cos(a) * 1.18, -1.45, Math.sin(a) * 1.18);
      const curve = new THREE.CatmullRomCurve3([top, mid, bot]);
      curves.push(curve);
      aGeos.push(new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)));
    }
    return { strataGeos: stGeos, arcCurves: curves, arcGeos: aGeos };
  }, []);

  // Colorize instances once on mount
  useEffect(() => {
    const streamMesh = streamMeshRef.current;
    if (streamMesh) {
      const palette = [
        new THREE.Color("#e4e4e7"), // VIEW_PRODUCT (silver-platinum)
        new THREE.Color("#94a3b8"), // ADD_TO_CART (cool steel)
        new THREE.Color("#34d399"), // PURCHASE (subtle emerald)
        new THREE.Color("#71717a"), // EMAIL_OPEN (zinc)
      ];
      for (let i = 0; i < STREAM_COUNT; i++) {
        streamMesh.setColorAt(i, palette[i % palette.length]);
      }
      if (streamMesh.instanceColor) streamMesh.instanceColor.needsUpdate = true;
    }

    const cohortMesh = cohortMeshRef.current;
    if (cohortMesh) {
      const activeCol = new THREE.Color("#34d399");
      const intentCol = new THREE.Color("#e4e4e7");
      const mutedCol = new THREE.Color("#64748b");
      for (let i = 0; i < COHORT_COUNT; i++) {
        cohortMesh.setColorAt(i, i % 5 === 0 ? mutedCol : i % 2 === 0 ? intentCol : activeCol);
      }
      if (cohortMesh.instanceColor) cohortMesh.instanceColor.needsUpdate = true;
    }
  }, []);

  // Explicit GPU resource disposal on unmount
  useEffect(() => {
    const coreGeo = coreGeoRef.current;
    const coreMat = coreMatRef.current;
    const ringGeo = ringGeoRef.current;
    const ringMat = ringMatRef.current;
    const strataMat = strataMatRef.current;
    const arcMat = arcMatRef.current;
    const streamGeo = streamGeoRef.current;
    const streamMat = streamMatRef.current;
    const cohortGeo = cohortGeoRef.current;
    const cohortMat = cohortMatRef.current;
    const pulseGeo = pulseGeoRef.current;
    const pulseMat = pulseMatRef.current;

    return () => {
      coreGeo?.dispose();
      coreMat?.dispose();
      ringGeo?.dispose();
      ringMat?.dispose();
      strataGeos.forEach((g) => g.dispose());
      strataMat?.dispose();
      arcGeos.forEach((g) => g.dispose());
      arcMat?.dispose();
      streamGeo?.dispose();
      streamMat?.dispose();
      cohortGeo?.dispose();
      cohortMat?.dispose();
      pulseGeo?.dispose();
      pulseMat?.dispose();
    };
  }, [arcGeos, strataGeos]);

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    const clampedDelta = Math.min(delta, 0.05);
    const dummy = dummyRef.current;

    if (rootRef.current) {
      const targetRotY =
        (pointerRef.current?.x ?? 0) * 0.28 + (scrollProgressRef.current ?? 0) * 0.45;
      const targetRotX =
        (pointerRef.current?.y ?? 0) * -0.14 + 0.14 - (scrollProgressRef.current ?? 0) * 0.12;
      rootRef.current.rotation.y = THREE.MathUtils.lerp(
        rootRef.current.rotation.y,
        targetRotY,
        1 - Math.exp(-5 * clampedDelta)
      );
      rootRef.current.rotation.x = THREE.MathUtils.lerp(
        rootRef.current.rotation.x,
        targetRotX,
        1 - Math.exp(-5 * clampedDelta)
      );
    }

    if (coreWireRef.current) {
      coreWireRef.current.rotation.y = t * 0.12;
      coreWireRef.current.rotation.z = Math.sin(t * 0.25) * 0.08;
    }

    if (coreMatRef.current) {
      coreMatRef.current.opacity = activeTier === "segment" ? 0.52 : 0.22;
    }
    if (ringMatRef.current) {
      ringMatRef.current.opacity = activeTier === "stream" ? 0.48 : 0.18;
    }
    if (strataMatRef.current) {
      strataMatRef.current.emissiveIntensity = activeTier === "warehouse" ? 0.42 : 0.14;
    }
    if (arcMatRef.current) {
      arcMatRef.current.opacity = activeTier === "warehouse" ? 0.62 : 0.24;
    }

    const streamMesh = streamMeshRef.current;
    if (streamMesh) {
      const speedMult = activeTier === "stream" ? 1.45 : 1.0;
      for (let i = 0; i < STREAM_COUNT; i++) {
        const s = streamSeeds[i];
        const a = s.angle + t * s.speed * speedMult;
        dummy.position.set(
          Math.cos(a) * s.radius,
          0.35 + s.yOffset + Math.sin(t * 1.4 + i) * 0.06,
          Math.sin(a) * s.radius * 0.88
        );
        dummy.scale.setScalar(s.scale * (activeTier === "stream" ? 1.18 : 0.95));
        dummy.updateMatrix();
        streamMesh.setMatrixAt(i, dummy.matrix);
      }
      streamMesh.instanceMatrix.needsUpdate = true;
    }

    const cohortMesh = cohortMeshRef.current;
    if (cohortMesh) {
      for (let i = 0; i < COHORT_COUNT; i++) {
        const c = cohortSeeds[i];
        const pulse = 1 + Math.sin(t * 2.1 + c.phase) * 0.16;
        const rotAngle = t * 0.16;
        const rx = c.x * Math.cos(rotAngle) - c.z * Math.sin(rotAngle);
        const rz = c.x * Math.sin(rotAngle) + c.z * Math.cos(rotAngle);
        dummy.position.set(rx, c.y + 0.1, rz);
        dummy.scale.setScalar(pulse * (activeTier === "segment" ? 1.25 : 0.95));
        dummy.updateMatrix();
        cohortMesh.setMatrixAt(i, dummy.matrix);
      }
      cohortMesh.instanceMatrix.needsUpdate = true;
    }

    const pulseMesh = pulseMeshRef.current;
    if (pulseMesh) {
      for (let i = 0; i < ARC_COUNT; i++) {
        const u = (t * 0.42 + i / ARC_COUNT) % 1;
        const pos = arcCurves[i].getPointAt(u);
        dummy.position.copy(pos);
        dummy.scale.setScalar(activeTier === "warehouse" ? 1.25 : 0.9);
        dummy.updateMatrix();
        pulseMesh.setMatrixAt(i, dummy.matrix);
      }
      pulseMesh.instanceMatrix.needsUpdate = true;
    }
  });

  const strataMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#1e293b",
        emissive: "#34d399",
        emissiveIntensity: 0.16,
        metalness: 0.4,
        roughness: 0.5,
        transparent: true,
        opacity: 0.72,
      }),
    []
  );

  const arcMat = useMemo(
    () =>
      new THREE.LineBasicMaterial({
        color: "#34d399",
        transparent: true,
        opacity: 0.3,
      }),
    []
  );

  useEffect(() => {
    strataMatRef.current = strataMat;
    arcMatRef.current = arcMat;
    return () => {
      strataMat.dispose();
      arcMat.dispose();
    };
  }, [arcMat, strataMat]);

  const arcLines = useMemo(
    () => arcGeos.map((geo) => new THREE.Line(geo, arcMat)),
    [arcGeos, arcMat]
  );

  return (
    <group ref={rootRef} position={[0, 0.25, 0]}>
      <ambientLight intensity={0.65} />
      <pointLight position={[3.5, 4, 4]} intensity={1.7} color="#f4f4f5" />
      <pointLight position={[-3.5, -2.5, 2]} intensity={1.1} color="#6ee7b7" />

      {/* Tier 1: Outer Event Ingestion Stream Ring */}
      <mesh rotation={[Math.PI / 2 - 0.22, 0.12, 0]} position={[0, 0.35, 0]}>
        <torusGeometry ref={ringGeoRef} args={[2.26, 0.01, 8, 96]} />
        <meshBasicMaterial ref={ringMatRef} color="#94a3b8" transparent opacity={0.28} />
      </mesh>
      <instancedMesh ref={streamMeshRef} args={[undefined, undefined, STREAM_COUNT]}>
        <sphereGeometry ref={streamGeoRef} args={[0.038, 8, 8]} />
        <meshBasicMaterial ref={streamMatRef} color="#ffffff" />
      </instancedMesh>

      {/* Tier 2: Hot Audience Segmentation Lattice */}
      <mesh ref={coreWireRef} position={[0, 0.1, 0]}>
        <icosahedronGeometry ref={coreGeoRef} args={[1.1, 1]} />
        <meshBasicMaterial ref={coreMatRef} color="#d4d4d8" wireframe transparent opacity={0.24} />
      </mesh>
      <instancedMesh ref={cohortMeshRef} args={[undefined, undefined, COHORT_COUNT]}>
        <sphereGeometry ref={cohortGeoRef} args={[0.052, 10, 10]} />
        <meshBasicMaterial ref={cohortMatRef} color="#ffffff" />
      </instancedMesh>

      {/* Tier 3: Cold Parquet / Snowflake Strata + Reverse-ETL Arcs */}
      {strataGeos.map((geo, idx) => (
        <mesh
          key={idx}
          geometry={geo}
          material={strataMat}
          position={[0, -1.35 - idx * 0.16, 0]}
          rotation={[0, idx * 0.2, 0]}
        />
      ))}
      {arcLines.map((lineObj, idx) => (
        <primitive key={idx} object={lineObj} />
      ))}
      <instancedMesh ref={pulseMeshRef} args={[undefined, undefined, ARC_COUNT]}>
        <sphereGeometry ref={pulseGeoRef} args={[0.036, 8, 8]} />
        <meshBasicMaterial ref={pulseMatRef} color="#6ee7b7" transparent opacity={0.9} />
      </instancedMesh>
    </group>
  );
}

export default function HeroTopology3DCanvas({
  activeTier,
  pointerRef,
  scrollProgressRef,
  onContextLost,
}: Props) {
  return (
    <Canvas
      dpr={[1, 2]}
      camera={{ position: [0, 0.15, 5.6], fov: 42 }}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.domElement.addEventListener(
          "webglcontextlost",
          (e) => {
            e.preventDefault();
            onContextLost?.();
          },
          false
        );
      }}
    >
      <TopologyScene
        activeTier={activeTier}
        pointerRef={pointerRef}
        scrollProgressRef={scrollProgressRef}
      />
    </Canvas>
  );
}
