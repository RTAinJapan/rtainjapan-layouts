import "modern-normalize/modern-normalize.css";
import "../styles/google-fonts.css";

import {render} from "../../render.js";
import {SyncDisplayProvider} from "../components/nameplate/sync-display.js";

const params = new URLSearchParams(location.search);
const layout = params.get("layout") ?? "4x3-1";

(async () => {
	const {default: App} = await import(`./game-scene/${layout}.tsx`);
	render(
		<SyncDisplayProvider>
			<App />
		</SyncDisplayProvider>,
	);
})();
