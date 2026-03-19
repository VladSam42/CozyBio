const DTYPE_RANGES: Record<string, [number, number]> = {
  uint8: [0, 255],
  uint16: [0, 65535],
  int8: [-128, 127],
  int16: [-32768, 32767],
  float32: [0, 1],
  float64: [0, 1],
}

export function dtypeRange(dtype: string): [number, number] {
  return DTYPE_RANGES[dtype] ?? [0, 255]
}
