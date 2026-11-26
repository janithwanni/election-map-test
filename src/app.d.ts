// See https://svelte.dev/docs/kit/types#app.d.ts
import type { ElectionData } from '#lib/data/types.ts';

declare global {
	namespace App {
		interface PageData {
			election: ElectionData;
		}
	}
}

export {};
