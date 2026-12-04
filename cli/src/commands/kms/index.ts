import { kmsGroup } from "./command";
import { kmsInfoCommand } from "./info/index";
import { kmsCommand, kmsListCommand } from "./list/index";
import { kmsNodesCommand } from "./nodes/index";
import {
	kmsEthereumCommand,
	kmsBaseCommand,
	kmsPhalaCommand,
} from "./chain/index";

export const kmsCommands = {
	group: kmsGroup,
	commands: [
		kmsCommand,
		kmsListCommand,
		kmsInfoCommand,
		kmsNodesCommand,
		kmsEthereumCommand,
		kmsBaseCommand,
		kmsPhalaCommand,
	],
};

export default kmsCommands;
