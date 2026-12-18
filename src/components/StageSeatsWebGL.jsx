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
  uniform vec4 u_seats[10]; // x,y = pixel center (WebGL coords), z = state (0=locked,1=open,2=occ,3=speak), w = radius

  void main() {
    vec2 px = v_uv * u_res;
    vec4 outColor = vec4(0.0);

    for (int i = 0; i < 10; i++) {
      vec4 st = u_seats[i];
      float radius = st.w;
      if (radius <= 1.0) continue;

      vec2 dvec = px - st.xy;
      float dist = length(dvec);
      if (dist > radius * 1.45) continue;

      float mode = st.z;
      float angle = atan(dvec.y, dvec.x);
      float spec = 0.5 + 0.5 * cos(angle - u_time * (mode > 2.5 ? 2.6 : 0.9) + float(i) * 0.6);

      float ringDist = abs(dist - radius);
      float ring = smoothstep(2.4, 0.5, ringDist);
      float outerHalo = exp(-pow(max(0.0, dist - radius) / (radius * 0.25), 2.0)) * (mode > 2.5 ? 0.52 : mode > 1.5 ? 0.24 : 0.14);
      float disc = smoothstep(radius, radius - 2.0, dist) * 0.18;

      vec3 baseCol = vec3(0.24, 0.30, 0.44);
      if (mode > 2.5) {
        baseCol = mix(vec3(0.22, 0.74, 0.98), vec3(0.38, 0.56, 1.0), spec);
      } else if (mode > 1.5) {
        baseCol = mix(vec3(0.25, 0.52, 0.96), vec3(0.55, 0.76, 1.0), spec * 0.7);
      } else if (mode > 0.5) {
        float pulse = 0.72 + 0.28 * sin(u_time * 2.4 + float(i));
        baseCol = vec3(0.14, 0.82, 0.65) * pulse;
      } else {
        baseCol = mix(vec3(0.22, 0.28, 0.40), vec3(0.46, 0.54, 0.70), spec * 0.6);
      }

      float alpha = clamp(ring * 0.85 + outerHalo + disc, 0.0, 0.92);
      outColor += vec4(baseCol * alpha, alpha);
    }

    gl_FragColor = clamp(outColor, 0.0, 1.0);
  }
`;

export default function StageSeatsWebGL({ seats = [], stageWrapRef, seatCircleRefs }) {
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
    let lastRenderMs = 0;
    let lastLayoutMs = 0;
    const cachedRects = new Float32Array(30); // cx, cy, rad per seat
    const startMs = performance.now();

    const measureSeats = (h) => {
      const wrapRect = stageWrapRef?.current?.getBoundingClientRect();
      if (!wrapRect) return;
      for (let i = 0; i < 10; i++) {
        const circleEl = seatCircleRefs?.current?.[i];
        if (circleEl) {
          const r = circleEl.getBoundingClientRect();
          cachedRects[i * 3] = r.left - wrapRect.left + r.width * 0.5;
          cachedRects[i * 3 + 1] = h - (r.top - wrapRect.top + r.height * 0.5);
          cachedRects[i * 3 + 2] = r.width * 0.5;
        }
      }
      lastLayoutMs = performance.now();
    };

    const onResize = () => {
      lastLayoutMs = 0;
    };
    window.addEventListener('resize', onResize);

    const render = (now) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) return;
      if (now - lastRenderMs < 80) return; // ~12.5fps thermal-safe cap
      lastRenderMs = now;

      const w = Math.max(1, Math.floor(canvas.clientWidth));
      const h = Math.max(1, Math.floor(canvas.clientHeight));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        lastLayoutMs = 0;
      }
      if (!lastLayoutMs || now - lastLayoutMs > 1500) {
        measureSeats(h);
      }

      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const flat = new Float32Array(40);
      const cur = seatsRef.current || [];
      for (let i = 0; i < 10; i++) {
        const s = cur[i];
        const rad = cachedRects[i * 3 + 2];
        if (rad > 1) {
          const mode = s?.speaking ? 3 : s?.person ? 2 : s?.locked ? 0 : 1;
          flat[i * 4] = cachedRects[i * 3];
          flat[i * 4 + 1] = cachedRects[i * 3 + 1];
          flat[i * 4 + 2] = mode;
          flat[i * 4 + 3] = rad;
        }
      }

      gl.uniform2f(uRes, w, h);
      gl.uniform1f(uTime, (now - startMs) / 1000);
      gl.uniform4fv(uSeats, flat);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    rafId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [stageWrapRef, seatCircleRefs]);

  return <canvas ref={canvasRef} className="cr-stage-webgl-canvas" aria-hidden="true" />;
}
