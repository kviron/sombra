//! Exact opaque RGBA validation for the Windows x64 WGC transport.
use std::arch::x86_64::{
    __m128i, _mm_and_si128, _mm_cmpeq_epi8, _mm_loadu_si128, _mm_movemask_epi8, _mm_set1_epi8,
};

pub(super) fn all_opaque(pixels: &[u8]) -> bool {
    if pixels.len() % 4 != 0 {
        return false;
    }
    const BLOCK: usize = 64;
    const ALPHA_LANES: i32 = 0x8888;
    let bulk = pixels.len() / BLOCK * BLOCK;
    // Windows x64 guarantees SSE2. Each unaligned load is wholly inside an
    // immutable 64-byte block; the tail below never reads outside the slice.
    unsafe {
        let opaque = _mm_set1_epi8(-1);
        let mut offset = 0;
        while offset < bulk {
            let at = pixels.as_ptr().add(offset);
            // All four corresponding lanes must be 0xff for their AND to be 0xff.
            // Ignore the RGB lanes, so arbitrary colours remain valid.
            let combined = _mm_and_si128(
                _mm_and_si128(_mm_loadu_si128(at.cast::<__m128i>()), _mm_loadu_si128(at.add(16).cast::<__m128i>())),
                _mm_and_si128(_mm_loadu_si128(at.add(32).cast::<__m128i>()), _mm_loadu_si128(at.add(48).cast::<__m128i>())),
            );
            if _mm_movemask_epi8(_mm_cmpeq_epi8(combined, opaque)) & ALPHA_LANES != ALPHA_LANES {
                return false;
            }
            offset += BLOCK;
        }
    }
    pixels[bulk..].chunks_exact(4).all(|pixel| pixel[3] == 255)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_every_alpha_lane_in_aligned_and_unaligned_blocks_and_tails() {
        for len in (0..=148).step_by(4) {
            let mut store = vec![0; len + 1];
            let pixels = &mut store[1..];
            for (i, pixel) in pixels.chunks_exact_mut(4).enumerate() {
                pixel.copy_from_slice(&[i as u8, 77, 14, 255]);
            }
            assert!(all_opaque(pixels));
            for i in (3..len).step_by(4) {
                for invalid in [0, 127, 254] {
                    pixels[i] = invalid;
                    assert!(!all_opaque(pixels), "len {len}, alpha {i}");
                }
                pixels[i] = 255;
            }
        }
        assert!(!all_opaque(&[255; 65]));
    }
}
