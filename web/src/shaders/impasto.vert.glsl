out vec2 vUv;
out vec3 vWorldPos;
out vec3 vT;
out vec3 vB;
out vec3 vN;

void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;

  mat3 m3 = mat3(modelMatrix);
  vec3 N = normalize(m3 * normal);
  vec3 T = normalize(m3 * vec3(1.0, 0.0, 0.0));
  T = normalize(T - dot(T, N) * N);
  vec3 B = cross(N, T);

  vT = T;
  vB = B;
  vN = N;

  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
