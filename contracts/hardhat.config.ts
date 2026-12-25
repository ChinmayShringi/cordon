import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    profiles: {
      default: {
        version: '0.8.27',
      },
    },
  },
  paths: {
    sources: './src',
    tests: './test',
  },
  networks: {
    hardhatMainnet: {
      type: 'edr-simulated',
      chainType: 'l1',
    },
    // The key is asked for only when a command uses this network. `npx hardhat keystore set
    // BSC_TESTNET_PRIVATE_KEY` keeps it encrypted, outside this repository.
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: 'https://bsc-testnet.bnbchain.org',
      accounts: [configVariable('BSC_TESTNET_PRIVATE_KEY')],
    },
  },
});
