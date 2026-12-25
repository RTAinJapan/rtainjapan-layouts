import "../styles/global";

import {createTheme, ThemeProvider, styled} from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import {Checklist} from "../components/checklist";
import {SceneSwitch} from "../components/scene-switch";
import {Schedule} from "../components/schedule";
import {Timekeeper} from "../components/timekeeper";
import {render} from "../../render";

const Container = styled("div")({
	color: "#000",
	height: "100vh",
	width: "100vw",
	padding: "16px",
	boxSizing: "border-box",
	display: "grid",
	// 右端はシーン切替。ボタンが並ぶだけなので幅を固定し、残りを左の 2 列で分ける
	gridTemplateColumns: "repeat(2, minmax(0, 1fr)) 360px",
	gridGap: "20px",
});

const Column = styled("div")({
	display: "grid",
	gridGap: "16px",
});

const LeftColumn = styled(Column)({
	height: "calc(100vh - 32px)",
	gridTemplateRows: "1fr auto",
});

const appTheme = createTheme({
	components: {
		MuiButton: {
			defaultProps: {
				variant: "contained",
			},
		},
	},
});

const App = () => (
	<ThemeProvider theme={appTheme}>
		<Container>
			<LeftColumn>
				<Timekeeper />
				<Checklist />
			</LeftColumn>
			<Column>
				<Schedule />
			</Column>
			<Column>
				<SceneSwitch />
			</Column>
		</Container>
	</ThemeProvider>
);

const twitterCallback = localStorage.getItem("twitter-callback");
localStorage.removeItem("twitter-callback");
if (twitterCallback) {
	const params = new URLSearchParams(twitterCallback);
	nodecg.sendMessage("twitter:loginSuccess", {
		oauthToken: params.get("oauth_token"),
		oauthVerifier: params.get("oauth_verifier"),
	});
}

const spotifyCallback = localStorage.getItem("spotify-callback");
localStorage.removeItem("spotify-callback");
if (spotifyCallback) {
	const params = new URLSearchParams(spotifyCallback);
	if (params.get("error")) {
		nodecg.log.error("Error after spotify callback");
	} else {
		const code = params.get("code");
		nodecg.sendMessage("spotify:authenticated", {code});
	}
}

render(
	<>
		<CssBaseline />
		<App />
	</>,
);
