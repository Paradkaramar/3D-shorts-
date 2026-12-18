"use client";

import React, { useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, OrbitControls } from "@react-three/drei";
import * as THREE from "three";

function CharacterBust({
  preset,
  accentColor,
}: {
  preset: string;
  accentColor: string;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state, delta) => {
    if (ref.current) {
      ref.current.rotation.y += delta * 0.45;
      ref.current.position.y = Math.sin(state.clock.elapsedTime * 1.8) * 0.04;
    }
  });

  const isBot = preset === "cyber-bot";
  const isOrb = preset === "companion-orb";

  return (
    <group ref={ref}>
      {isOrb ? (
        <mesh position={[0, 1.0, 0]} castShadow>
          <sphereGeometry args={[0.52, 28, 28]} />
          <meshStandardMaterial color={accentColor} metalness={0.65} roughness={0.22} />
        </mesh>
      ) : (
        <>
          <mesh position={[0, 0.85, 0]} castShadow>
            {isBot ? <boxGeometry args={[0.62, 0.72, 0.38]} /> : <capsuleGeometry args={[0.28, 0.48, 8, 16]} />}
            <meshStandardMaterial color={accentColor} metalness={0.4} roughness={0.35} />
          </mesh>
          <mesh position={[0, 1.5, 0]} castShadow>
            {isBot ? <boxGeometry args={[0.42, 0.38, 0.38]} /> : <sphereGeometry args={[0.25, 24, 24]} />}
            <meshStandardMaterial color={isBot ? "#1e2230" : "#e2c7b3"} roughness={0.42} />
          </mesh>
          <mesh position={[-0.08, 1.53, 0.21]}>
            <sphereGeometry args={[0.036, 12, 12]} />
            <meshStandardMaterial color="#38bdf8" emissive="#06b6d4" emissiveIntensity={1.5} />
          </mesh>
          <mesh position={[0.08, 1.53, 0.21]}>
            <sphereGeometry args={[0.036, 12, 12]} />
            <meshStandardMaterial color="#38bdf8" emissive="#06b6d4" emissiveIntensity={1.5} />
          </mesh>
        </>
      )}
    </group>
  );
}

export function CharacterPreview3D({
  preset = "stylized-hero",
  accentColor = "#7c3aed",
  className = "h-48 w-full",
}: {
  preset?: string;
  accentColor?: string;
  className?: string;
}) {
  return (
    <div className={`relative rounded-xl overflow-hidden bg-[#07080d] border border-[var(--border-subtle)] ${className}`}>
      <Canvas dpr={[1, 1.5]} camera={{ position: [0, 1.25, 2.7], fov: 40 }}>
        <ambientLight intensity={0.5} />
        <directionalLight position={[3, 4, 3]} intensity={1.6} color="#ffffff" />
        <directionalLight position={[-3, 2, -2]} intensity={1.2} color="#8b5cf6" />
        <pointLight position={[0, 2, 2]} intensity={0.8} color="#06b6d4" />
        <CharacterBust preset={preset} accentColor={accentColor} />
        <ContactShadows position={[0, 0.15, 0]} opacity={0.45} scale={5} blur={2} />
        <OrbitControls enableZoom={false} enablePan={false} target={[0, 1.1, 0]} />
      </Canvas>
      <span className="pointer-events-none absolute bottom-2 right-2 text-[10px] font-mono text-cyan-300 bg-black/60 px-2 py-0.5 rounded border border-white/10">
        Interactive 3D Rig
      </span>
    </div>
  );
}
