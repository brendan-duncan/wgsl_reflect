// From https://stackoverflow.com/questions/5678432/decompressing-half-precision-floats-in-javascript
export function float16ToFloat32(float16: number): number {
    var s = (float16 & 0x8000) >> 15;
    var e = (float16 & 0x7C00) >> 10;
    var f = float16 & 0x03FF;

    if (e == 0) {
      return (s ? -1:1) * Math.pow(2, -14) * (f / Math.pow(2, 10));
    } else if (e == 0x1F) {
      return f ? NaN : ((s ? -1 : 1) * Infinity);
    }

    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + (f / Math.pow(2, 10)));
}

const float32View = new Float32Array(1);
const int32View = new Int32Array(float32View.buffer);

// Convert binary32 to binary16, rounding halfway values to the even significand.
export function float32ToFloat16(value: number): number {
  float32View[0] = value;
  const bits = int32View[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 255;
  const fraction = bits & 0x7fffff;
  if (exponent === 255 && fraction) return sign | 0x7e00;
  if (exponent > 142) return sign | 0x7c00;
  if (exponent < 102) return sign;

  const subnormal = exponent < 113;
  const significand = subnormal ? fraction | 0x800000 : fraction;
  const shift = subnormal ? 126 - exponent : 13;
  const bias = (1 << (shift - 1)) - 1 + ((significand >>> shift) & 1);
  const rounded = (significand + bias) >>> shift;
  return sign | (((subnormal ? 0 : exponent - 112) << 10) + rounded);
}

// Unsigned 11- and 10-bit floats (rg11b10ufloat): no sign bit, a 5-bit exponent
// with a bias of 15, and a 6- or 5-bit mantissa.
function unsignedFloatToFloat32(v: number, mantissaBits: number): number {
  const e = (v >> mantissaBits) & 0x1F;
  const m = v & ((1 << mantissaBits) - 1);
  if (e === 0) {
    return m * Math.pow(2, -14 - mantissaBits);
  }
  if (e === 0x1F) {
    return m ? NaN : Infinity;
  }
  return Math.pow(2, e - 15) * (1 + m / (1 << mantissaBits));
}

function float32ToUnsignedFloat(f: number, mantissaBits: number): number {
  if (Number.isNaN(f)) {
    return (0x1F << mantissaBits) | 1;
  }
  if (f <= 0) {
    return 0; // Negative values clamp to zero.
  }
  if (f === Infinity) {
    return 0x1F << mantissaBits;
  }
  let e = Math.floor(Math.log2(f));
  if (Math.pow(2, e) > f) {
    e--;
  } else if (Math.pow(2, e + 1) <= f) {
    e++;
  }
  if (e < -14) {
    // Denormal. Rounding up to 1 << mantissaBits gives the smallest normal.
    return Math.round(f / Math.pow(2, -14 - mantissaBits));
  }
  let m = Math.round((f / Math.pow(2, e) - 1) * (1 << mantissaBits));
  if (m === (1 << mantissaBits)) {
    m = 0;
    e++;
  }
  if (e > 15) {
    return 0x1F << mantissaBits; // Overflow to infinity.
  }
  return ((e + 15) << mantissaBits) | m;
}

export function float11ToFloat32(f11: number): number {
  return unsignedFloatToFloat32(f11, 6);
}

export function float10ToFloat32(f10: number): number {
  return unsignedFloatToFloat32(f10, 5);
}

export function float32ToFloat11(f: number): number {
  return float32ToUnsignedFloat(f, 6);
}

export function float32ToFloat10(f: number): number {
  return float32ToUnsignedFloat(f, 5);
}
