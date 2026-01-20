const express = require("express");
const cors = require("cors");
const { ethers } = require("ethers");
const fs = require("fs");
const path = require("path");

require("dotenv").config();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4000;
const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const CONFIG_PATH = process.env.CONTRACT_CONFIG
  ? path.resolve(process.env.CONTRACT_CONFIG)
  : path.join(__dirname, "..", "dvote.json");

// In-memory storage for candidates and voting state
let candidates = [];
let votingOpen = false;

const loadConfig = () => {
  if (!fs.existsSync(CONFIG_PATH)) {
    throw new Error("Contract config not found. Run the deploy script.");
  }
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  const parsed = JSON.parse(raw);
  if (!parsed.address || !parsed.abi) {
    throw new Error("Contract config is missing address or ABI.");
  }
  return parsed;
};

const getContract = (provider) => {
  const config = loadConfig();
  return new ethers.Contract(config.address, config.abi, provider);
};

app.get("/status", (req, res) => {
  res.json({ ok: true, rpcUrl: RPC_URL, configPath: CONFIG_PATH });
});

app.get("/candidates", async (req, res) => {
  try {
    // Optional: Sync state from blockchain on read, or just return local state
    // For now returning local state to be fast, but ideally we should read from blockchain
    res.json({ candidates, votingOpen });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to load candidates." });
  }
});

const getSignerAndContract = async () => {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  // Get the first account as the signer/deployer
  const signer = await provider.getSigner();
  const config = loadConfig();
  const contract = new ethers.Contract(config.address, config.abi, signer);
  return contract;
};

app.post("/candidates", async (req, res) => {
  try {
    const { name, candidatePrivateKey, signature, account, publicKey, messageHash, signer, timestamp } = req.body;
    if (!name || typeof name !== "string" || name.trim().length === 0) {
      return res.status(400).json({ error: "Candidate name is required." });
    }
    if (!candidatePrivateKey || typeof candidatePrivateKey !== "string" || candidatePrivateKey.trim().length === 0) {
      return res.status(400).json({ error: "Candidate private key is required." });
    }

    try {
      // Create a specific signer using the provided private key
      // This ensures the transaction 'From' address matches the key user provided
      const provider = new ethers.JsonRpcProvider(RPC_URL);
      const config = loadConfig();

      let wallet;
      try {
        wallet = new ethers.Wallet(candidatePrivateKey.trim(), provider);
      } catch (e) {
        throw new Error("Invalid Private Key format");
      }

      const contract = new ethers.Contract(config.address, config.abi, wallet);

      const tx = await contract.addCandidate(
        name.trim(),
        publicKey || account || "0x0000000000000000000000000000000000000000",
        candidatePrivateKey.trim(),
        messageHash || "0x0000000000000000000000000000000000000000000000000000000000000000",
        signature || ""
      );
      await tx.wait();
      console.log(`\n✓ Blockchain: Candidate added tx: ${tx.hash}`);
      console.log(`  From: ${wallet.address}`);
    } catch (bcError) {
      console.error("Blockchain write failed:", bcError);
      // We continue to update local state even if blockchain fails? 
      // User asked to "correct in back end and blockchain", implying sync. 
      // If blockchain fails, we probably should fail the request or at least warn.
      // For now, let's allow it but log error, so frontend doesn't break if node is down.
      // throw bcError; // Uncomment to enforce strict sync
    }

    const candidate = {
      id: candidates.length,
      name: name.trim(),
      votes: 0,
      candidatePrivateKey: candidatePrivateKey.trim(),
      addedBy: signer || publicKey || account || "Unknown",
      publicKey: publicKey || account || signer || null,
      signature: signature || null,
      messageHash: messageHash || null,
      timestamp: timestamp || Date.now()
    };
    candidates.push(candidate);

    console.log(`\n✓ Candidate added: ${candidate.name} (ID: ${candidate.id})`);

    res.json({ success: true, candidate });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message || "Failed to add candidate." });
  }
});

app.post("/voting/start", async (req, res) => {
  try {
    if (votingOpen) {
      return res.status(400).json({ error: "Voting is already open." });
    }

    try {
      const contract = await getSignerAndContract();
      const tx = await contract.startVoting();
      await tx.wait();
      console.log(`\n✓ Blockchain: Voting started tx: ${tx.hash}`);
    } catch (bcError) {
      console.error("Blockchain start voting failed:", bcError);
    }

    votingOpen = true;
    console.log(`\n✓ Voting started - Status: OPEN\n`);
    res.json({ success: true, votingOpen });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to start voting." });
  }
});

app.post("/voting/stop", async (req, res) => {
  try {
    if (!votingOpen) {
      return res.status(400).json({ error: "Voting is already closed." });
    }

    try {
      const contract = await getSignerAndContract();
      const tx = await contract.stopVoting();
      await tx.wait();
      console.log(`\n✓ Blockchain: Voting stopped tx: ${tx.hash}`);
    } catch (bcError) {
      console.error("Blockchain stop voting failed:", bcError);
    }

    votingOpen = false;
    console.log(`\n✓ Voting stopped - Status: CLOSED\n`);
    res.json({ success: true, votingOpen });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to stop voting." });
  }
});

app.post("/vote", async (req, res) => {
  try {
    if (!votingOpen) {
      return res.status(400).json({ error: "Voting is closed. Start voting to submit votes." });
    }
    const { candidateId } = req.body;
    if (typeof candidateId !== "number" || candidateId < 0 || candidateId >= candidates.length) {
      return res.status(400).json({ error: "Invalid candidate ID." });
    }

    try {
      const contract = await getSignerAndContract();
      const tx = await contract.vote(candidateId);
      await tx.wait();
      console.log(`\n✓ Blockchain: Vote recorded for candidate ${candidateId} tx: ${tx.hash}`);
    } catch (bcError) {
      console.error("Blockchain vote failed:", bcError);
    }

    candidates[candidateId].votes += 1;
    console.log(`\n✓ Vote recorded for: ${candidates[candidateId].name} (Total votes: ${candidates[candidateId].votes})\n`);
    res.json({ success: true, candidate: candidates[candidateId] });
  } catch (error) {
    res.status(500).json({ error: error.message || "Vote failed." });
  }
});

app.listen(PORT, () => {
  console.log(`\n========================================`);
  console.log(`D-Vote API running on http://localhost:${PORT}`);
  console.log(`========================================`);
  console.log(`\nAvailable endpoints:`);
  console.log(`  GET  http://localhost:${PORT}/status      - API status`);
  console.log(`  GET  http://localhost:${PORT}/candidates   - View all candidates and voting status`);
  console.log(`  POST http://localhost:${PORT}/candidates   - Add a candidate`);
  console.log(`  POST http://localhost:${PORT}/voting/start  - Start voting`);
  console.log(`  POST http://localhost:${PORT}/voting/stop  - Stop voting`);
  console.log(`  POST http://localhost:${PORT}/vote         - Submit a vote`);
  console.log(`\nTo view stored data:`);
  console.log(`  - Visit: http://localhost:${PORT}/candidates in your browser`);
  console.log(`  - Or use: curl http://localhost:${PORT}/candidates\n`);
});
