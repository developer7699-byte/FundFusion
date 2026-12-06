// Manual deposit helper — send test USDT from the gas wallet to a deposit
// address on BSC testnet, the real way the watcher credits balances.
//
//   Dry check (derive gas wallet, show balances):
//     node --env-file=.env scripts/manual-fund.mjs
//   Fund an address with test USDT:
//     node --env-file=.env scripts/manual-fund.mjs 0x<depositAddress> 50
//   Fund an address with testnet BNB, so it can pay its own gas:
//     node --env-file=.env scripts/manual-fund.mjs 0x<address> 0.02 --bnb
//
// The --bnb mode exists for testing a deposit from an outside wallet: a
// MetaMask account holding the token still cannot send it without gas.
//
// Throwaway dev utility; not part of the app.
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbiItem,
  parseEther,
  parseUnits,
  formatUnits,
  formatEther,
  isAddress,
} from 'viem'
import { mnemonicToAccount } from 'viem/accounts'
import { bscTestnet } from 'viem/chains'

const args = process.argv.slice(2)
const sendBnb = args.includes('--bnb')
const [rawTo, amount = sendBnb ? '0.02' : '50'] = args.filter((a) => a !== '--bnb')
// EVM addresses are case-insensitive; lowercase it so a non-EIP-55-checksummed
// copy from the UI still validates and sends.
const to = rawTo ? rawTo.toLowerCase() : rawTo
const rpc = process.env.BSC_RPC_HTTP_URL
const usdt = process.env.USDT_CONTRACT_ADDRESS
const gasWalletEnv = process.env.BSC_GAS_WALLET_ADDRESS

// The gas wallet is m/44'/60'/0'/1/0 (api/src/chain/test-token.md).
const account = mnemonicToAccount(process.env.BSC_HD_SEED, {
  path: "m/44'/60'/0'/1/0",
})
if (account.address.toLowerCase() !== gasWalletEnv.toLowerCase()) {
  throw new Error(
    `Derived ${account.address} but BSC_GAS_WALLET_ADDRESS is ${gasWalletEnv}. Path or seed mismatch.`,
  )
}

const pub = createPublicClient({ chain: bscTestnet, transport: http(rpc) })
const ERC20_BAL = parseAbiItem('function balanceOf(address) view returns (uint256)')
const TRANSFER = parseAbiItem('function transfer(address to, uint256 value) returns (bool)')

const bnb = await pub.getBalance({ address: account.address })
const bal = await pub.readContract({ address: usdt, abi: [ERC20_BAL], functionName: 'balanceOf', args: [account.address] })
console.log('gas wallet :', account.address, '(derivation matches env ✓)')
console.log('BNB        :', formatEther(bnb))
console.log('test USDT  :', formatUnits(bal, 18))

if (!to) {
  console.log('\nNo recipient given — dry check only. Pass an address + amount to fund.')
  process.exit(0)
}
if (!isAddress(to)) throw new Error(`Not an address: ${to}`)

const wallet = createWalletClient({ account, chain: bscTestnet, transport: http(rpc) })
console.log(`\nSending ${amount} ${sendBnb ? 'BNB' : 'test USDT'} → ${to} ...`)
const hash = sendBnb
  ? await wallet.sendTransaction({
      account,
      chain: bscTestnet,
      to,
      value: parseEther(amount),
    })
  : await wallet.writeContract({
      account,
      chain: bscTestnet,
      address: usdt,
      abi: [TRANSFER],
      functionName: 'transfer',
      args: [to, parseUnits(amount, 18)],
    })
console.log('tx hash    :', hash)
console.log('waiting for the transaction receipt (mined)...')
const receipt = await pub.waitForTransactionReceipt({ hash })
console.log('mined in block:', receipt.blockNumber, '· status:', receipt.status)
if (sendBnb) {
  console.log('\nThat address can now pay its own gas. Nothing is credited by')
  console.log('this: BNB is not the asset the ledger holds.')
} else {
  console.log('\nNow the deposit watcher (every 5s) waits 15 confirmations (~45s)')
  console.log('before crediting the ledger. Refresh the wallet screen after that.')
}
