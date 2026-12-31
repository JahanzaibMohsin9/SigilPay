// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "forge-std/Script.sol";
import {SigilPassSBT} from "../src/SigilPassSBT.sol";
import {SigilVault} from "../src/SigilVault.sol";

contract DeploySigilPay is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerKey);
        address feeTreasury = vm.envOr("FEE_TREASURY_ADDRESS", deployer);
        uint16 feeBps = uint16(vm.envOr("PROTOCOL_FEE_BPS", uint256(50))); // 0.50%

        vm.startBroadcast(deployerKey);

        SigilPassSBT sbt = new SigilPassSBT();
        SigilVault vault = new SigilVault(address(sbt), feeTreasury, feeBps);
        sbt.setVault(address(vault));

        vm.stopBroadcast();

        console2.log("=== SigilPay Deployed ===");
        console2.log("Chain ID:     ", block.chainid);
        console2.log("Deployer:     ", deployer);
        console2.log("Fee Treasury: ", feeTreasury);
        console2.log("Fee (bps):    ", feeBps);
        console2.log("SigilPassSBT: ", address(sbt));
        console2.log("SigilVault:   ", address(vault));
    }
}
