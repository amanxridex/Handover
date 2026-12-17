import React, { useEffect, useRef } from 'react';

const VERT_SRC = `
  attribute vec2 a_pos;
  varying vec2 v_uv;
  void main() {
    v_uv = a_pos * 0.5 + 0.5;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

const FRAG_SRC = `
  precision mediump float;
  varying vec2 v_uv;
  uniform vec2 u_res;
  uniform float u_time;
  uniform vec3 u_seats[10]; // x = locked(0/1), y = occupied(0/1), z = speaking(0/1)

  void main() {
    vec2 px = v_uv * u_res;
    float colW = u_res.x / 5.0;
    float rowH = u_res.y / 2.0;
    float radius = min(colW * 0.34, rowH * 0.28);
    vec4 outColor = vec4(0.0);

    for (int i = 0; i < 10; i++) {
      float c = mod(float(i), 5.0);
      float r = floor(float(i) / 5.0);
      // Align with top 48px circle inside each 5x2 grid cell (WebGL Y=0 is bottom)
      vec2 center = vec2((c + 0.5) * colW, r < 0.5 ? u_res.y * 0.78 : u_res.y * 0.27);
      vec2 dvec = px - center;
      float dist = length(dvec);
      if (dist > radius * 1.55) continue;

      vec3 st = u_seats[i];
      float isLocked = st.x;
      float isOcc = st.y;
      float isSpeak = st.z;

      float angle = atan(dvec.y, dvec.x);
      float spec = 0.5 + 0.5 * cos(angle - u_time * (isSpeak > 0.5 ? 2.6 : 0.8) + float(i) * 0.6);

      // 3D beveled circular pedestal ring
      float ringDist = abs(dist - radius);
      float ring = smoothstep(3.2, 0.6, ringDist);
      float outerHalo = exp(-pow(max(0.0, dist - radius) / (radius * 0.28), 2.0)) * (isSpeak > 0.5 ? 0.55 : isOcc > 0.5 ? 0.28 : 0.16);
      float disc = smoothstep(radius, radius - 3.0, dist) * 0.22;

      vec3 baseCol = vec3(0.24, 0.32, 0.48); // locked default
      if (isSpeak > 0.5) {
        baseCol = mix(vec3(0.22, 0.74, 0.98), vec3(0.38, 0.56, 1.0), spec);
      } else if (isOcc > 0.5) {
        baseCol = mix(vec3(0.25, 0.52, 0.96), vec3(0.55, 0.76, 1.0), spec * 0.7);
      } else if (isLocked < 0.5) {
        float pulse = 0.7 + 0.3 * sin(u_time * 2.4 + float(i));
        baseCol = vec3(0.14, 0.82, 0.65) * pulse;
      } else {
        baseCol = mix(vec3(0.20, 0.25, 0.36), vec3(0.42, 0.48, 0.62), spec * 0.55);
      }

      float alpha = clamp(ring * 0.82 + outerHalo + disc, 0.0, 0.92);
      outColor += vec4(baseCol * alpha, alpha);
    }

    gl_FragColor = clamp(outColor, 0.0, 1.0);
  }
`;

export default function StageSeatsWebGL({ seats = [] }) {
  const canvasRef = useRef(null);
  const seatsRef = useRef(seats);
  seatsRef.current = seats;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return undefined;

    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };

    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uTime = gl.getUniformLocation(prog, 'u_time');
    const uSeats = gl.getUniformLocation(prog, 'u_seats');

    let rafId = 0;
    const startMs = performance.now();

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const flat = new Float32Array(30);
      const cur = seatsRef.current || [];
      for (let i = 0; i < 10; i++) {
        const s = cur[i];
        flat[i * 3] = s?.locked ? 1 : 0;
        flat[i * 3 + 1] = s?.person ? 1 : 0;
        flat[i * 3 + 2] = s?.speaking ? 1 : 0;
      }

      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, (performance.now() - startMs) / 1000);
      gl.uniform3fv(uSeats, flat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, []);

  return <canvas ref={canvasRef} className="cr-stage-webgl-canvas" aria-hidden="true" />;
}
