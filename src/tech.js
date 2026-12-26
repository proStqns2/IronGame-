import * as T from 'three'

// Next-generation Stark tech, rendered entirely as pooled additive overlays so
// they layer over the existing flight and combat FX without touching collision
// or simulation. Every subsystem degrades gracefully on low detail settings.
const V = T.Vector3
const add = { transparent:true, depthWrite:false, blending:T.AdditiveBlending, toneMapped:false }

const GLSL_HEX = `
  // Distance to the nearest hex-cell edge for a tiled plane coordinate.
  float hexEdge(vec2 uv){
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a,a) < dot(b,b) ? a : b;
    float d = max(dot(abs(gv), normalize(vec2(1.0, 1.7320508))), abs(gv).x);
    return smoothstep(0.5, 0.4, d);
  }
`

export function tech(scene, hero){
  const group = new T.Group(); scene.add(group)
  const ink = new T.Color(0x75edff)
  const tmp = new V()

  // --- Nanotech hex barrier ---------------------------------------------
  // A translucent energy shell that snaps up while the guard holds. The hex
  // lattice, fresnel rim and impact ripple are all computed in the fragment
  // shader from the unit sphere, so the geometry stays cheap.
  const shieldMat = new T.ShaderMaterial({
    ...add, side:T.DoubleSide,
    uniforms:{ ink:{value:new T.Color(0x75edff)}, strength:{value:0}, clock:{value:0},
               ripple:{value:new T.Vector3()}, rippleAge:{value:99} },
    vertexShader:`varying vec3 vN; varying vec3 vW; varying vec3 vP;
      void main(){ vN=normalize(normalMatrix*normal); vec4 w=modelMatrix*vec4(position,1.0);
        vW=w.xyz; vP=position; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`uniform vec3 ink; uniform float strength, clock, rippleAge; uniform vec3 ripple;
      varying vec3 vN; varying vec3 vW; varying vec3 vP;
      ${GLSL_HEX}
      void main(){
        vec3 viewDir = normalize(cameraPosition - vW);
        float fres = pow(1.0 - max(dot(viewDir, vN), 0.0), 2.3);
        vec3 sp = normalize(vP);
        vec2 uv = vec2(atan(sp.z, sp.x), asin(clamp(sp.y, -1.0, 1.0))) * vec2(7.0, 9.0);
        float grid = hexEdge(uv);
        float d = distance(vP, ripple);
        float ring = exp(-abs(d - rippleAge * 1.7) * 5.5) * exp(-rippleAge * 2.2);
        float scan = 0.5 + 0.5 * sin(vP.y * 9.0 - clock * 4.0);
        float a = strength * (0.08 + 0.55 * fres + 0.5 * grid * (0.35 + 0.65 * fres) + ring * 1.4);
        vec3 c = mix(ink, vec3(1.0), clamp(fres * 0.6 + ring, 0.0, 1.0));
        gl_FragColor = vec4(c, a);
      }`
  })
  const shield = new T.Mesh(new T.SphereGeometry(1, 40, 28), shieldMat)
  shield.visible = false; shield.frustumCulled = false; shield.renderOrder = 6
  group.add(shield)
  let shieldStrength = 0, rippleLife = 99
  const shieldPos = new V()
  function setShield(point, color, target, dt){
    if(color!=null)shieldMat.uniforms.ink.value.set(color)
    if(point)shieldPos.copy(point)
    shield.position.copy(shieldPos)
    const s = 1.72 + 0.16 * Math.sin((performance.now?.()||0) * 0.004)
    shield.scale.setScalar(s)
    shieldStrength += (target - shieldStrength) * Math.min(1, dt * 12)
    shieldMat.uniforms.strength.value = shieldStrength
    shieldMat.uniforms.clock.value += dt
    rippleLife += dt
    shieldMat.uniforms.rippleAge.value = rippleLife
    shield.visible = shieldStrength > 0.01
  }
  function shieldHit(worldPoint){
    if(!shield.visible)return
    shield.worldToLocal(tmp.copy(worldPoint))
    shieldMat.uniforms.ripple.value.copy(tmp)
    rippleLife = 0
  }

  // --- Arc-reactor overload ---------------------------------------------
  // An expanding EMP shockwave: a fresnel shell plus a billboarded electric
  // annulus. Pooled so rapid boosts never allocate.
  const MAX_OVERLOAD = 6
  const shellMat = () => new T.ShaderMaterial({
    ...add, side:T.DoubleSide,
    uniforms:{ ink:{value:new T.Color(0x75edff)}, age:{value:1} },
    vertexShader:`varying vec3 vN; varying vec3 vW;
      void main(){ vN=normalize(normalMatrix*normal); vec4 w=modelMatrix*vec4(position,1.0);
        vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`uniform vec3 ink; uniform float age; varying vec3 vN; varying vec3 vW;
      void main(){ vec3 viewDir=normalize(cameraPosition - vW);
        float fres=pow(1.0-max(dot(viewDir,vN),0.0),2.4);
        float a=fres*(1.0-age); vec3 c=mix(ink,vec3(1.0),fres*0.7);
        gl_FragColor=vec4(c, a*0.9); }`
  })
  const ringMat = () => new T.ShaderMaterial({
    ...add, side:T.DoubleSide,
    uniforms:{ ink:{value:new T.Color(0x75edff)}, age:{value:1} },
    vertexShader:`varying vec2 vL; void main(){ vL=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader:`uniform vec3 ink; uniform float age; varying vec2 vL;
      void main(){ float r=length(vL);
        float band=smoothstep(0.5,0.66,r)*(1.0-smoothstep(0.98,1.04,r));
        float ang=atan(vL.y,vL.x);
        float arcs=0.55+0.45*sin(ang*9.0+age*30.0)*sin(ang*3.0-age*17.0);
        float a=band*(1.0-age)*(0.5+0.5*arcs);
        gl_FragColor=vec4(mix(ink,vec3(1.0),0.5), a); }`
  })
  const overloads = Array.from({length:MAX_OVERLOAD}, () => {
    const shell = new T.Mesh(new T.IcosahedronGeometry(1, 2), shellMat())
    const ring = new T.Mesh(new T.RingGeometry(0.5, 1.0, 56), ringMat())
    shell.frustumCulled = ring.frustumCulled = false
    shell.visible = ring.visible = false
    group.add(shell, ring)
    return { shell, ring, age:1, energy:1 }
  })
  let overloadCursor = 0
  function overload(point, color, energy = 1){
    const b = overloads[overloadCursor++ % MAX_OVERLOAD]
    b.age = 0; b.energy = energy
    b.shell.material.uniforms.ink.value.set(color ?? ink)
    b.ring.material.uniforms.ink.value.set(color ?? ink)
    b.shell.position.copy(point); b.ring.position.copy(point)
    b.shell.visible = b.ring.visible = true
  }
  function updateOverloads(dt, camera){
    for(const b of overloads){
      if(b.age >= 1)continue
      b.age = Math.min(1, b.age + dt * 1.6)
      const grow = 1 - Math.pow(1 - b.age, 2)
      const radius = 1 + grow * (10 * b.energy)
      b.shell.scale.setScalar(radius)
      b.shell.material.uniforms.age.value = b.age
      b.ring.scale.setScalar(radius * 1.05)
      b.ring.material.uniforms.age.value = b.age
      if(camera)b.ring.quaternion.copy(camera.quaternion)
      if(b.age >= 1)b.shell.visible = b.ring.visible = false
    }
  }

  // --- Holographic warp echo --------------------------------------------
  // A fading phantom of the suit left in the boost wake. Each echo snapshots
  // the hero transform once, then dissolves with scanlines and flicker.
  const MAX_ECHO = 6
  const echoGeoBody = new T.CapsuleGeometry(0.27, 1.0, 4, 12)
  echoGeoBody.translate(0, 0.77, 0)
  const echoGeoHead = new T.SphereGeometry(0.16, 14, 12)
  echoGeoHead.translate(0, 1.5, 0)
  const echoMat = () => new T.ShaderMaterial({
    ...add, side:T.DoubleSide,
    uniforms:{ ink:{value:new T.Color(0x75edff)}, opacity:{value:0}, clock:{value:0}, seed:{value:0} },
    vertexShader:`varying vec3 vN; varying vec3 vW; varying float vY;
      void main(){ vN=normalize(normalMatrix*normal); vec4 w=modelMatrix*vec4(position,1.0);
        vW=w.xyz; vY=position.y; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader:`uniform vec3 ink; uniform float opacity, clock, seed; varying vec3 vN; varying vec3 vW; varying float vY;
      void main(){ vec3 viewDir=normalize(cameraPosition - vW);
        float fres=pow(1.0-max(dot(viewDir,vN),0.0),1.6);
        float scan=0.5+0.5*sin(vY*34.0-clock*22.0+seed);
        float flicker=0.82+0.18*sin(clock*45.0+seed*3.1);
        float a=opacity*(0.18+0.72*fres)*(0.45+0.55*scan)*flicker;
        vec3 c=mix(ink, vec3(0.85,0.97,1.0), fres*0.5);
        gl_FragColor=vec4(c, a); }`
  })
  const echoes = Array.from({length:MAX_ECHO}, () => {
    const mat = echoMat()
    const body = new T.Mesh(echoGeoBody, mat)
    const head = new T.Mesh(echoGeoHead, mat)
    body.frustumCulled = head.frustumCulled = false
    body.visible = head.visible = false
    body.matrixAutoUpdate = head.matrixAutoUpdate = false
    group.add(body, head)
    return { body, head, mat, age:1, life:0.7, seed:Math.random()*6.28 }
  })
  let echoCursor = 0, echoClock = 0
  function echo(matrix, color){
    const e = echoes[echoCursor++ % MAX_ECHO]
    e.body.matrix.copy(matrix); e.head.matrix.copy(matrix)
    e.body.matrixWorldNeedsUpdate = e.head.matrixWorldNeedsUpdate = true
    e.mat.uniforms.ink.value.set(color ?? ink)
    e.age = 0; e.body.visible = e.head.visible = true
  }
  function updateEchoes(dt){
    echoClock += dt
    for(const e of echoes){
      if(e.age >= 1)continue
      e.age = Math.min(1, e.age + dt / e.life)
      e.mat.uniforms.opacity.value = (1 - e.age) * (1 - e.age)
      e.mat.uniforms.clock.value = echoClock
      if(e.age >= 1)e.body.visible = e.head.visible = false
    }
  }

  // --- Self-repair nanites ----------------------------------------------
  // A field of motes that spiral inward to the chest while the suit rebuilds.
  const N = 200
  const repairPos = new Float32Array(N * 3)
  const repairSeed = new Float32Array(N)
  const repairData = Array.from({length:N}, () => ({
    theta: Math.random() * 6.283, phi: Math.acos(2 * Math.random() - 1),
    radius: 0.6 + Math.random() * 1.1, spin: 0.6 + Math.random() * 1.4,
    climb: 0.4 + Math.random() * 1.2, phase: Math.random()
  }))
  for(let i = 0; i < N; i++)repairSeed[i] = Math.random()
  const repairGeo = new T.BufferGeometry()
  repairGeo.setAttribute('position', new T.BufferAttribute(repairPos, 3).setUsage(T.DynamicDrawUsage))
  repairGeo.setAttribute('seed', new T.BufferAttribute(repairSeed, 1))
  const repairMat = new T.ShaderMaterial({
    ...add,
    uniforms:{ ink:{value:new T.Color(0x9dffd0)}, scale:{value:600}, clock:{value:0} },
    vertexShader:`uniform float scale, clock; attribute float seed; varying float vS;
      void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0);
        gl_Position=projectionMatrix*mv;
        float tw=0.5+0.5*sin(clock*6.0+seed*40.0);
        gl_PointSize=scale*(0.35+tw)*(1.0/max(1.0,-mv.z));
        vS=seed; }`,
    fragmentShader:`varying float vS; uniform vec3 ink;
      void main(){ vec2 uv=gl_PointCoord*2.0-1.0; float r=length(uv);
        float a=smoothstep(1.0,0.0,r); a*=a;
        gl_FragColor=vec4(ink+vec3(0.25), a*0.85); }`
  })
  const repair = new T.Points(repairGeo, repairMat)
  repair.frustumCulled = false; repair.visible = false
  group.add(repair)
  const repairTarget = new V()
  let repairStrength = 0
  function setRepair(point, color, strength){
    if(color != null)repairMat.uniforms.ink.value.set(color)
    if(point)repairTarget.copy(point)
    repair.position.copy(repairTarget)
    repairStrength = strength
    repair.visible = strength > 0.01
  }
  function updateRepair(dt, time){
    if(!repair.visible)return
    repairMat.uniforms.clock.value = time
    for(let i = 0; i < N; i++){
      const m = repairData[i], t = (time * m.climb + m.phase) % 1
      const r = m.radius * (0.18 + 0.82 * (1 - t))
      const a = m.theta + time * m.spin
      const x = r * Math.sin(m.phi) * Math.cos(a)
      const z = r * Math.sin(m.phi) * Math.sin(a)
      const y = (0.4 + 1.3 * t) - 0.2
      repairPos[i*3] = x; repairPos[i*3+1] = y; repairPos[i*3+2] = z
    }
    repairGeo.attributes.position.needsUpdate = true
  }

  // --- Tactical scan ping -----------------------------------------------
  // A flat ground ring that sweeps outward from a takeoff or landing point,
  // like the suit painting the battlefield.
  const MAX_SCAN = 4
  const scanMat = () => new T.ShaderMaterial({
    ...add, side:T.DoubleSide,
    uniforms:{ ink:{value:new T.Color(0x75edff)}, age:{value:1} },
    vertexShader:`varying vec2 vL; void main(){ vL=position.xy;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader:`uniform vec3 ink; uniform float age; varying vec2 vL;
      void main(){ float r=length(vL);
        float band=smoothstep(0.82,0.95,r)*(1.0-smoothstep(1.0,1.08,r));
        float a=band*(1.0-age)*0.9; gl_FragColor=vec4(ink,a); }`
  })
  const scans = Array.from({length:MAX_SCAN}, () => {
    const ring = new T.Mesh(new T.RingGeometry(0.86, 1.0, 64), scanMat())
    ring.rotation.x = -Math.PI / 2
    ring.frustumCulled = false; ring.visible = false
    group.add(ring)
    return { ring, age:1, energy:1 }
  })
  let scanCursor = 0
  function scan(point, color, energy = 1){
    const s = scans[scanCursor++ % MAX_SCAN]
    s.age = 0; s.energy = energy
    s.ring.material.uniforms.ink.value.set(color ?? ink)
    s.ring.position.copy(point); s.ring.visible = true
  }
  function updateScans(dt){
    for(const s of scans){
      if(s.age >= 1)continue
      s.age = Math.min(1, s.age + dt * 1.1)
      s.ring.scale.setScalar(1 + s.age * 22 * s.energy)
      s.ring.material.uniforms.age.value = s.age
      if(s.age >= 1)s.ring.visible = false
    }
  }

  function update(dt, time, detail, camera){
    if(detail === 0){ // Low detail: drop the heaviest overlays.
      for(const e of echoes){ e.body.visible = e.head.visible = false }
      repair.visible = false
    } else {
      updateEchoes(dt)
      updateRepair(dt, time)
    }
    updateOverloads(dt, camera)
    updateScans(dt)
    if(shieldStrength > 0.01)shieldMat.uniforms.clock.value += dt
  }
  function clear(){
    shieldStrength = 0; shield.visible = false
    for(const b of overloads)b.shell.visible = b.ring.visible = false
    for(const e of echoes)e.body.visible = e.head.visible = false
    for(const s of scans)s.ring.visible = false
    repair.visible = false
  }
  return { shield:setShield, shieldHit, overload, echo, repair:setRepair, scan, update, clear,
    get shieldActive(){ return shieldStrength > 0.01 } }
}
