import type { GeoStream } from 'd3-geo';

/**
 * A d3-geo stream filter placed after projection: skips points within `minDist2` (squared screen
 * pixels) of the last point emitted on the same line/ring. The first point of each line/ring is
 * always kept, as is the last one (so long straight edges keep their true end point).
 */
export function thinStream(out: GeoStream, minDist2: number): GeoStream {
	let lastX = 0;
	let lastY = 0;
	let pendX = 0;
	let pendY = 0;
	let hasPending = false;
	let first = true;

	return {
		point(x, y) {
			if (first) {
				out.point(x, y);
				lastX = x;
				lastY = y;
				first = false;
				hasPending = false;
				return;
			}
			const dx = x - lastX;
			const dy = y - lastY;
			if (dx * dx + dy * dy >= minDist2) {
				out.point(x, y);
				lastX = x;
				lastY = y;
				hasPending = false;
			} else {
				pendX = x;
				pendY = y;
				hasPending = true;
			}
		},
		lineStart() {
			first = true;
			hasPending = false;
			out.lineStart();
		},
		lineEnd() {
			if (hasPending) out.point(pendX, pendY);
			hasPending = false;
			out.lineEnd();
		},
		polygonStart() {
			out.polygonStart();
		},
		polygonEnd() {
			out.polygonEnd();
		},
		sphere() {
			out.sphere?.();
		}
	};
}
