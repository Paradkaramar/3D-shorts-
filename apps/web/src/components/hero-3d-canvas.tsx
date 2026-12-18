"use client";

import React, { useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, MeshDistortMaterial, OrbitControls, Sparkles, Torus } from "@react-three/drei";
import * as THREE from "three";

function StudioCoreSculpture() {
  const groupRef = useRef<THREE.Group>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const ring2Ref = useRef<THREE.Mesh>(null);

  useFrame((state, delta) => {
    if (groupRef.current) {
      groupRef.current.rotation.y += delta * 0.25;
      groupRef.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.4) * 0.12;
    }
    if (ringRef.current) {
      ringRef.current.rotation.z += delta * 0.45;
    }
    if (ring2Ref.current) {
      ring2Ref.current.rotation.x -= delta * 0.35;
    }
  });

  return (
    <group ref={groupRef}>
      <Float speed={2} rotationIntensity={0.4} floatIntensity={0.7}>
        <mesh castShadow receiveShadow>
          <icosahedronGeometry args={[1.18, 3]} />
          <MeshDistortMaterial
            color="#0f172a"
            emissive="#10b981"
            emissiveIntensity={0.32}
            roughness={0.18}
            metalness={0.85}
            distort={0.28}
            speed={2.1}
          />
        </mesh>

        <mesh scale={1.34}>
          <icosahedronGeometry args={[1, 1]} />
          <meshBasicMaterial color="#06b6d4" wireframe transparent opacity={0.28} />
        </mesh>
      </Float>

      <Torus ref={ringRef} args={[2.05, 0.025, 16, 100]} rotation={[Math.PI / 3, 0.3, 0]}>
        <meshStandardMaterial color="#8b5cf6" emissive="#8b5cf6" emissiveIntensity={1.2} />
      </Torus>

      <Torus ref={ring2Ref} args={[2.4, 0.02, 16, 100]} rotation={[-Math.PI / 4, -0.4, 0]}>
        <meshStandardMaterial color="#10b981" emissive="#10b981" emissiveIntensity={1.1} />
      </Torus>

      <Sparkles count={45} scale={5} size={2.2} speed={0.4} color="#06b6d4" />
    </group>
  );
}

export function Hero3DCanvas({ className = "h-[360px] w-full" }: { className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-white/10 bg-[#060913]/80 ${className}`}>
      <Canvas camera={{ position: [0, 0.4, 5.2], fov: 42 }} dpr={[1, 1.75]}>
        <ambientLight intensity={0.45} />
        <directionalLight position={[4, 5, 4]} intensity={1.8} color="#10b981" />
        <directionalLight position={[-4, -2, 3]} intensity={1.4} color="#8b5cf6" />
        <pointLight position={[0, 3, -3]} intensity={1.5} color="#06b6d4" />
        <StudioCoreSculpture />
        <OrbitControls enableZoom={false} enablePan={false} autoRotate autoRotateSpeed={0.6} />
      </Canvas>
      <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-slate-300/80">
        <span className="rounded-full bg-black/50 px-2.5 py-1 backdrop-blur-md border border-white/10">
          REALTIME WEBGL • R3F ENGINE
        </span>
        <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-emerald-300 border border-emerald-400/30">
          Drag to Orbit
        </span>
      </div>
    </div>
  );
}
