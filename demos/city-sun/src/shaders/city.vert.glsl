#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aFacade;
layout(location = 3) in vec4 aParams;
layout(location = 4) in vec2 aGrid;
layout(location = 5) in vec4 aPane;
layout(location = 6) in vec3 aWall;
layout(location = 7) in vec3 aGlass;
layout(location = 8) in vec3 aRoof;
uniform mat4 uViewProjection;
uniform vec3 uOrigin;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vFacade;
out vec4 vParams;
out vec2 vGrid;
out vec4 vPane;
out vec3 vWall;
out vec3 vGlass;
out vec3 vRoof;
void main() {
  vec3 local = aPosition - uOrigin;
  vWorld = aPosition;
  vNormal = aNormal;
  vFacade = aFacade;
  vParams = aParams;
  vGrid = aGrid;
  vPane = aPane;
  vWall = aWall;
  vGlass = aGlass;
  vRoof = aRoof;
  gl_Position = uViewProjection * vec4(local, 1.0);
}
