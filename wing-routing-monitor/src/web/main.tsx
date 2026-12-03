import "./styles.css";
import {createRoot} from "react-dom/client";
import {App} from "./App";
import {connect} from "./store";

connect();
createRoot(document.getElementById("root")!).render(<App />);
