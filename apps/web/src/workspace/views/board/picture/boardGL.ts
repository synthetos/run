import { lens, type View } from './scene3d.ts';
import type { BoardPicture } from './types.ts';
import type { boardMesh } from './boardMesh.ts';

const vertex = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 color;
uniform vec3 cam, lens;
uniform vec4 map;
uniform vec2 center;
out vec3 at, rgb;
out vec2 uv;
void main(){
  float a=cam.x,t=cam.y;
  vec2 p=pos.xz-center;
  float d=p.y*cos(a)-p.x*sin(a);
  at=vec3(p.x*cos(a)+p.y*sin(a),pos.y*cos(t)-d*sin(t),pos.y*sin(t)+d*cos(t));
  rgb=color/255.;
  uv=pos.xz*map.xy+map.zw;
  float farZ=lens.z-at.z;
  gl_Position=vec4(at.xy*lens.xy,farZ-10.,farZ);
}`;
const fragment = `#version 300 es
precision highp float;
in vec3 at, rgb;
in vec2 uv;
uniform sampler2D face;
out vec4 pixel;
void main(){
  vec4 ink=texture(face,uv);
  vec3 surface=rgb.r<0. ? mix(vec3(.92),ink.rgb,ink.a) : rgb;
  vec3 normal=normalize(cross(dFdx(at),dFdy(at)));
  pixel=vec4(surface*(.5+.55*max(0.,dot(normal,normalize(vec3(-.35,.6,.75))))),1.);
}`;

function programFor(gl: WebGL2RenderingContext) {
  const program = gl.createProgram()!;
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    throw new Error('Board shader unavailable');
  }
  gl.useProgram(program);
  return program;
}

export function renderer(gl: WebGL2RenderingContext, board: BoardPicture, mesh: Awaited<ReturnType<typeof boardMesh>>) {
  const program = programFor(gl);
  const buffer = gl.createBuffer();
  const extra = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STATIC_DRAW);
  function bind(target: WebGLBuffer|null) {
    gl.bindBuffer(gl.ARRAY_BUFFER,target);
    for (const i of [0,1]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i,3,gl.FLOAT,false,24,i*12);
    }
  }
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,mesh.image);
  gl.generateMipmap(gl.TEXTURE_2D);
  const [x,y,w,h] = board.outline;
  const scale = board.model.pixelsPerMm;
  gl.uniform4f(gl.getUniformLocation(program,'map'),scale/board.width,scale/board.height,(x+w/2)/board.width,(y+h/2)/board.height);
  gl.enable(gl.DEPTH_TEST);
  return {
    draw(view: View, parts?: Float32Array, showBoard=true) {
      const l = lens(view);
      gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      gl.uniform3f(gl.getUniformLocation(program,'cam'),view.yaw,view.tilt,0);
      gl.uniform3f(gl.getUniformLocation(program,'lens'),l.x,l.y,l.distance);
      gl.uniform2f(gl.getUniformLocation(program,'center'),view.center ?? 0,view.middle ?? 0);
      if (showBoard) {
        bind(buffer);
        gl.drawArrays(gl.TRIANGLES,0,mesh.vertices.length/6);
      }
      if (parts) {
        bind(extra);
        gl.bufferData(gl.ARRAY_BUFFER,parts,gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.TRIANGLES,0,parts.length/6);
      }
    },
    dispose() { gl.deleteBuffer(extra); gl.deleteBuffer(buffer); gl.deleteTexture(texture); gl.deleteProgram(program); },
  };
}
