// One shared Rust room per meeting link on static sites.
import init, { LocalRoom } from "./meeting.js";

const room = init().then(() => new LocalRoom());
self.onconnect = async ({ ports: [port] }) => (await room).connect(port);
