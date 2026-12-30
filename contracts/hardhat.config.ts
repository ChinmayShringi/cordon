import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

// After 22:55 UTC a test can cross midnight while the chain clock stays on the previous day.
// One hour ahead keeps the local chain on the next UTC day. A clock behind real time breaks permits.
function localChainDate(now = new Date()) {
  const seconds = now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds();
  if (seconds > 22 * 3600 + 55 * 60) return new Date(now.getTime() + 60 * 60 * 1000);
  return now;
}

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
      initialDate: localChainDate(),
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
