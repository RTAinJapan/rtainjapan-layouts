import "../styles/global";

import {createTheme, ThemeProvider, styled} from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import {Studio} from "../components/studio";
import {render} from "../../render";

const Container = styled("div")({
	color: "#000",
	height: "100vh",
	padding: "16px",
	boxSizing: "border-box",
	display: "grid",
	gridTemplateRows: "minmax(0, 1fr)",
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

render(
	<>
		<CssBaseline />
		<ThemeProvider theme={appTheme}>
			<Container>
				<Studio />
			</Container>
		</ThemeProvider>
	</>,
);
