import { useEffect, useState } from "react";
import { ethers } from "ethers";
import dvote from "./dvote.json";

const LOCAL_CHAIN_ID = 31337;
const API_BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:4000";

const shortAddress = (address) => {
  if (!address) return "";
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
};

const getWinnerSummary = (list) => {
  if (!list || list.length === 0) {
    return "No candidates yet.";
  }
  let maxVotes = -1;
  for (const candidate of list) {
    if (candidate.votes > maxVotes) {
      maxVotes = candidate.votes;
    }
  }
  if (maxVotes <= 0) {
    return "No votes yet.";
  }
  const winners = list.filter((candidate) => candidate.votes === maxVotes);
  if (winners.length === 1) {
    return `${winners[0].name} (${maxVotes} votes)`;
  }
  const names = winners.map((candidate) => candidate.name).join(", ");
  return `Tie: ${names} (${maxVotes} votes each)`;
};

function App() {
  const [account, setAccount] = useState("");
  const [contract, setContract] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [votingOpen, setVotingOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [newCandidate, setNewCandidate] = useState("");
  const [candidatePrivateKey, setCandidatePrivateKey] = useState("");
  const [networkName, setNetworkName] = useState("");
  const [networkOk, setNetworkOk] = useState(true);
  const [signatureDetails, setSignatureDetails] = useState(null);
  const [showStoredData, setShowStoredData] = useState(false);
  const [blockchainData, setBlockchainData] = useState(null);
  const winnerSummary = getWinnerSummary(candidates);

  const hasConfig =
    dvote &&
    typeof dvote.address === "string" &&
    dvote.address.length > 0 &&
    Array.isArray(dvote.abi) &&
    dvote.abi.length > 0;

  const loadCandidates = async () => {
    try {
      // Load from backend storage (no fees)
      const response = await fetch(`${API_BASE_URL}/candidates`);
      const data = await response.json();
      if (response.ok) {
        setCandidates(data.candidates || []);
        setVotingOpen(data.votingOpen || false);
      } else {
        setMessage(data.error || "Failed to load candidates.");
      }
    } catch (error) {
      setMessage(error.message || "Failed to load candidates.");
    }
  };

  const switchNetwork = async () => {
    if (!window.ethereum) return;
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: "0x7A69" }], // 31337 in hex
      });
    } catch (switchError) {
      // This error code indicates that the chain has not been added to MetaMask.
      if (switchError.code === 4902) {
        try {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: "0x7A69",
                chainName: "Hardhat Localhost",
                nativeCurrency: {
                  name: "ETH",
                  symbol: "ETH",
                  decimals: 18,
                },
                rpcUrls: ["http://127.0.0.1:8545"],
              },
            ],
          });
        } catch (addError) {
          setMessage(addError.message || "Could not add network.");
        }
      } else {
        setMessage(switchError.message || "Could not switch network.");
      }
    }
  };

  const setupWithProvider = async (provider, activeAccount) => {
    const network = await provider.getNetwork();
    const chainId = Number(network.chainId);
    setNetworkName(network.name || "unknown");
    const ok = chainId === LOCAL_CHAIN_ID;
    setNetworkOk(ok);
    if (!ok) {
      // Allow user to switch manually via button if auto-switch is not preferred, or guide them. 
      // We can also try to auto-switch immediately:
      switchNetwork();
      setMessage("Switching to Localhost 8545...");
    } else {
      setMessage("");
    }

    setAccount(activeAccount);

    // Only create contract if address is valid and not empty
    if (hasConfig && dvote.address && dvote.address.length > 0) {
      try {
        const signer = await provider.getSigner();
        const activeContract = new ethers.Contract(dvote.address, dvote.abi, signer);
        setContract(activeContract);
      } catch (error) {
        console.warn("Could not create contract instance:", error);
        setContract(null);
      }
    } else {
      setContract(null);
    }

    await loadCandidates();
  };

  const connectWallet = async () => {
    try {
      if (!window.ethereum) {
        setMessage("MetaMask not found. Install it to continue.");
        return;
      }

      const provider = new ethers.BrowserProvider(window.ethereum);
      const accounts = await provider.send("eth_requestAccounts", []);
      await setupWithProvider(provider, accounts[0]);
    } catch (error) {
      setMessage(error.message || "Wallet connection failed.");
    }
  };

  const refresh = async () => {
    try {
      await loadCandidates();
      setMessage("");
    } catch (error) {
      setMessage(error.message || "Could not refresh data.");
    }
  };

  const viewBlockchainData = async () => {
    if (!account) {
      setMessage("Connect your wallet first to view blockchain data.");
      return;
    }

    if (!hasConfig || !dvote.address || dvote.address.length === 0) {
      setMessage("Contract address not configured. Please deploy the contract first.");
      setBlockchainData(null);
      return;
    }

    try {
      setMessage("Loading blockchain data...");

      // Check if contract has code deployed
      const provider = new ethers.BrowserProvider(window.ethereum);
      try {
        const code = await provider.getCode(dvote.address);
        if (code === "0x" || code === "0x0" || !code || code.length < 3) {
          setMessage(`Contract not deployed at address ${dvote.address}. Make sure Hardhat node is running (npm run node in contracts folder) and MetaMask is connected to Localhost 8545.`);
          setBlockchainData(null);
          return;
        }
      } catch (codeError) {
        setMessage(`Error checking contract: ${codeError.message}. Make sure Hardhat node is running on localhost:8545 and MetaMask is connected to the correct network.`);
        setBlockchainData(null);
        return;
      }

      // Create contract instance if not already created
      let activeContract = contract;
      if (!activeContract) {
        const signer = await provider.getSigner();
        activeContract = new ethers.Contract(dvote.address, dvote.abi, signer);
      }

      let count;
      try {
        count = await activeContract.candidatesCount();
      } catch (error) {
        // If candidatesCount fails, contract might not be deployed or ABI mismatch
        setMessage(`Cannot read from contract. Error: ${error.message || "Contract may not be deployed or ABI mismatch"}`);
        setBlockchainData(null);
        return;
      }

      const items = [];

      for (let i = 0; i < Number(count); i += 1) {
        try {
          const details = await activeContract.getCandidateDetails(i);
          items.push({
            id: i,
            name: details.name,
            votes: Number(details.votes),
            publicKey: details.publicKey,
            candidatePrivateKey: details.candidatePrivateKey,
            messageHash: details.messageHash,
            signature: details.signature,
            timestamp: Number(details.timestamp)
          });
        } catch (e) {
          try {
            // Fallback to basic getCandidate
            const [name, votes] = await activeContract.getCandidate(i);
            items.push({ id: i, name, votes: Number(votes) });
          } catch (err) {
            console.error(`Error loading candidate ${i}:`, err);
          }
        }
      }

      let open = false;
      try {
        open = await activeContract.votingOpen();
      } catch (e) {
        console.error("Error reading votingOpen:", e);
      }

      setBlockchainData({ candidates: items, votingOpen: open });
      if (items.length === 0) {
        setMessage("Blockchain contract is deployed but has no candidates yet.");
      } else {
        setMessage(`Blockchain data loaded: ${items.length} candidate(s) found.`);
      }
    } catch (error) {
      const errorMsg = error.reason || error.message || "Failed to load blockchain data.";
      setMessage(`Error: ${errorMsg}. Make sure the contract is deployed and Hardhat node is running.`);
      setBlockchainData(null);
    }
  };

  const requestSignature = async (message, actionType) => {
    if (!window.ethereum) {
      throw new Error("MetaMask not found. Please install MetaMask.");
    }
    if (!account) {
      throw new Error("Please connect your wallet first.");
    }

    try {
      const provider = new ethers.BrowserProvider(window.ethereum);
      const signer = await provider.getSigner();

      // Compute message hash (this is what gets signed)
      const messageHash = ethers.hashMessage(message);

      // Get signature from MetaMask
      const signature = await signer.signMessage(message);

      // Verify who signed it (recover address from signature)
      const recoveredAddress = ethers.verifyMessage(message, signature);

      return {
        signature,
        messageHash,
        signer: recoveredAddress,
        publicKey: account, // Wallet address (public key)
        message,
        actionType
      };
    } catch (error) {
      if (error.code === 4001) {
        throw new Error("Signature request rejected.");
      }
      throw error;
    }
  };

  const vote = async (candidateId) => {
    if (!account) {
      setMessage("Connect your wallet first.");
      return;
    }
    if (!votingOpen) {
      setMessage("Voting is closed. Start voting to submit votes.");
      return;
    }
    const candidate = candidates.find(c => c.id === candidateId);
    if (!candidate) {
      setMessage("Invalid candidate.");
      return;
    }

    try {
      const message = `Confirm vote for: ${candidate.name}\n\nThis signature proves your intent to vote. No transaction fees will be charged.`;
      setMessage("Please confirm in MetaMask...");
      const sigDetails = await requestSignature(message, "Vote");

      setMessage("Recording vote...");
      const response = await fetch(`${API_BASE_URL}/vote`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          candidateId,
          signature: sigDetails.signature,
          account
        }),
      });
      const data = await response.json();
      if (response.ok) {
        await loadCandidates();
        setMessage("Vote recorded successfully!");
        setSignatureDetails(sigDetails);
      } else {
        setMessage(data.error || "Vote failed.");
      }
    } catch (error) {
      setMessage(error.message || "Vote failed.");
    }
  };

  const addCandidate = async (event) => {
    event.preventDefault();
    if (!account) {
      setMessage("Connect your wallet first.");
      return;
    }
    const name = newCandidate.trim();
    const privateKey = candidatePrivateKey.trim();
    if (!name) {
      setMessage("Candidate name is required.");
      return;
    }
    if (!privateKey) {
      setMessage("Candidate private key is required.");
      return;
    }
    try {
      const message = `Confirm adding new candidate: ${name}\n\nThis signature proves your intent to add a candidate. No transaction fees will be charged.`;
      setMessage("Please confirm in MetaMask...");
      const sigDetails = await requestSignature(message, "Add Candidate");

      setMessage("Adding candidate...");
      const response = await fetch(`${API_BASE_URL}/candidates`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name,
          candidatePrivateKey: privateKey,
          publicKey: sigDetails.publicKey,
          messageHash: sigDetails.messageHash,
          signature: sigDetails.signature,
          signer: sigDetails.signer,
          timestamp: Date.now()
        }),
      });
      const data = await response.json();
      if (response.ok) {
        setNewCandidate("");
        setCandidatePrivateKey("");
        await loadCandidates();
        setMessage("Candidate added successfully!");
        setSignatureDetails(sigDetails);
      } else {
        setMessage(data.error || "Add candidate failed.");
      }
    } catch (error) {
      setMessage(error.message || "Add candidate failed.");
    }
  };

  const startVoting = async () => {
    if (!account) {
      setMessage("Connect your wallet first.");
      return;
    }
    if (votingOpen) {
      setMessage("Voting is already open.");
      return;
    }
    try {
      const message = `Confirm starting the voting process\n\nThis signature proves your intent to open voting. No transaction fees will be charged.`;
      setMessage("Please confirm in MetaMask...");
      const sigDetails = await requestSignature(message, "Start Voting");

      setMessage("Starting voting...");
      const response = await fetch(`${API_BASE_URL}/voting/start`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ signature: sigDetails.signature, account }),
      });
      const data = await response.json();
      if (response.ok) {
        await loadCandidates();
        setMessage("Voting is now open.");
        setSignatureDetails(sigDetails);
      } else {
        setMessage(data.error || "Start voting failed.");
      }
    } catch (error) {
      setMessage(error.message || "Start voting failed.");
    }
  };

  const stopVoting = async () => {
    if (!account) {
      setMessage("Connect your wallet first.");
      return;
    }
    if (!votingOpen) {
      setMessage("Voting is already closed.");
      return;
    }
    try {
      const message = `Confirm stopping the voting process\n\nThis signature proves your intent to close voting. No transaction fees will be charged.`;
      setMessage("Please confirm in MetaMask...");
      const sigDetails = await requestSignature(message, "Stop Voting");

      setMessage("Stopping voting...");
      const response = await fetch(`${API_BASE_URL}/voting/stop`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ signature: sigDetails.signature, account }),
      });
      const data = await response.json();
      if (response.ok) {
        await loadCandidates();
        setMessage("Voting is now closed.");
        setSignatureDetails(sigDetails);
      } else {
        setMessage(data.error || "Stop voting failed.");
      }
    } catch (error) {
      setMessage(error.message || "Stop voting failed.");
    }
  };

  useEffect(() => {
    // Load candidates from backend on mount
    loadCandidates();

    const tryAutoConnect = async () => {
      if (!window.ethereum || !hasConfig) return;
      const provider = new ethers.BrowserProvider(window.ethereum);
      const accounts = await provider.send("eth_accounts", []);
      if (accounts.length > 0) {
        await setupWithProvider(provider, accounts[0]);
      }
    };

    tryAutoConnect();
  }, [hasConfig]);

  useEffect(() => {
    if (!window.ethereum) return;

    const handleAccountsChanged = (accounts) => {
      if (accounts.length === 0) {
        setAccount("");
        setContract(null);
        setCandidates([]);
        setVotingOpen(false);
      } else {
        const provider = new ethers.BrowserProvider(window.ethereum);
        setupWithProvider(provider, accounts[0]).catch(() => { });
      }
    };

    const handleChainChanged = () => {
      window.location.reload();
    };

    window.ethereum.on("accountsChanged", handleAccountsChanged);
    window.ethereum.on("chainChanged", handleChainChanged);

    return () => {
      window.ethereum.removeListener("accountsChanged", handleAccountsChanged);
      window.ethereum.removeListener("chainChanged", handleChainChanged);
    };
  }, [hasConfig]);

  return (
    <div className="page">
      <header className="hero">
        <div className="hero__text">
          <p className="eyebrow">Student Blockchain Project</p>
          <h1>D-Vote</h1>
          <p className="lead">
            A decentralized voting system built for beginners. Add candidates, start
            voting, and click to add votes while voting is open.
          </p>

          <div className="actions">
            <button className="btn" onClick={connectWallet}>
              {account ? "Wallet Connected" : "Connect Wallet"}
            </button>
            <button className="btn ghost" onClick={refresh}>
              Refresh
            </button>
            <button className="btn ghost" onClick={() => setShowStoredData(!showStoredData)}>
              {showStoredData ? "Hide" : "View"} Stored Data
            </button>
            {account && (
              <button className="btn ghost" onClick={viewBlockchainData}>
                View Blockchain Data
              </button>
            )}
          </div>

          <div className="meta">
            <span>Account: {account ? shortAddress(account) : "Not connected"}</span>
            <span>Network: {networkName || "Unknown"}</span>
            <span>Network OK: {networkOk ? "Yes" : "No"}</span>
          </div>
        </div>

        <div className="hero__panel">
          <div className="panel">
            <h3>Quick Status</h3>
            <p className="panel__item">
              Contract: {hasConfig ? shortAddress(dvote.address) : "Not deployed"}
            </p>
            <p className="panel__item">Candidates: {candidates.length}</p>
            <p className="panel__item">Voting: {votingOpen ? "Open" : "Closed"}</p>
          </div>
        </div>
      </header>

      <section className="grid">
        <div className="card">
          <h2>Vote for a candidate</h2>
          {!hasConfig && (
            <p className="hint">
              Run the deploy script to generate `dvote.json` with the contract
              address and ABI.
            </p>
          )}
          <div className="vote-controls">
            <button
              className="btn"
              onClick={startVoting}
              disabled={votingOpen}
            >
              Start voting
            </button>
            <button
              className="btn ghost"
              onClick={stopVoting}
              disabled={!account || !votingOpen}
            >
              Stop voting
            </button>
          </div>
          <p className="hint">
            Voting is currently {votingOpen ? "open" : "closed"}.
          </p>
          {!votingOpen && <div className="winner">Winner: {winnerSummary}</div>}
          <div className="candidate-list">
            {candidates.map((candidate) => (
              <div className="candidate" key={candidate.id}>
                <div>
                  <div className="candidate__name">{candidate.name}</div>
                  <div className="candidate__votes">{candidate.votes} votes</div>
                </div>
                <button
                  className="btn small"
                  onClick={() => vote(candidate.id)}
                  disabled={!votingOpen || !account}
                >
                  Vote
                </button>
              </div>
            ))}
            {candidates.length === 0 && (
              <p className="hint">No candidates yet. Add a new one.</p>
            )}
          </div>
        </div>

        <div className="card">
          <h2>Add a candidate</h2>
          <p className="hint">Anyone can add candidates before or during voting.</p>
          <form className="form" onSubmit={addCandidate}>
            <input
              type="text"
              placeholder="Candidate name"
              value={newCandidate}
              onChange={(event) => setNewCandidate(event.target.value)}
            />
            <input
              type="text"
              placeholder="Candidate Private Key (e.g., 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80)"
              value={candidatePrivateKey}
              onChange={(event) => setCandidatePrivateKey(event.target.value)}
            />
            <p className="hint">Enter the private key for this candidate (e.g., Account #0, #1, #2, etc.)</p>
            <button className="btn" type="submit">
              Add Candidate
            </button>
          </form>
        </div>
      </section>

      {showStoredData && (
        <section className="grid">
          <div className="card stored-data">
            <h2>📊 Stored Data (Backend)</h2>
            <p className="hint">All data currently stored in backend database</p>
            <div className="data-section">
              <h3>Storage Location: Backend (In-Memory)</h3>
              <p className="hint">Data is stored in backend server memory. View at: <code>http://localhost:4000/candidates</code></p>

              <div className="candidates-data">
                <h4>Candidates ({candidates.length})</h4>
                {candidates.length === 0 ? (
                  <p className="hint">No candidates stored yet.</p>
                ) : (
                  candidates.map((candidate) => (
                    <div key={candidate.id} className="data-item">
                      <div className="data-header">
                        <strong>ID {candidate.id}: {candidate.name}</strong>
                        <span>{candidate.votes} votes</span>
                      </div>
                      <div className="data-details">
                        {candidate.candidatePrivateKey && (
                          <div><strong>Private Key:</strong> <code className="signature">{candidate.candidatePrivateKey}</code></div>
                        )}
                        {candidate.publicKey && (
                          <div><strong>Public Key:</strong> <code>{candidate.publicKey}</code></div>
                        )}
                        {candidate.messageHash && (
                          <div><strong>Message Hash:</strong> <code className="hash">{candidate.messageHash}</code></div>
                        )}
                        {candidate.signature && (
                          <div><strong>Signature:</strong> <code className="signature">{candidate.signature}</code></div>
                        )}
                        {candidate.timestamp && (
                          <div><strong>Timestamp:</strong> {new Date(candidate.timestamp).toLocaleString()}</div>
                        )}
                        {candidate.addedBy && (
                          <div><strong>Added By:</strong> {candidate.addedBy}</div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="voting-status-data">
                <h4>Voting Status</h4>
                <p><strong>Status:</strong> {votingOpen ? "OPEN" : "CLOSED"}</p>
              </div>
            </div>
          </div>
        </section>
      )}

      {blockchainData && (
        <section className="grid">
          <div className="card stored-data blockchain-data">
            <h2>⛓️ Blockchain Data</h2>
            <p className="hint">Data stored on blockchain contract</p>
            <div className="data-section">
              <h3>Storage Location: Blockchain Contract</h3>
              <p className="hint">Contract Address: <code>{dvote.address}</code></p>
              <p className="hint" style={{ marginTop: '8px', fontSize: '0.85rem' }}>
                Note: If you see an error, make sure the contract is deployed and Hardhat node is running.
              </p>

              <div className="candidates-data">
                <h4>Candidates ({blockchainData.candidates.length})</h4>
                {blockchainData.candidates.length === 0 ? (
                  <p className="hint">No candidates stored on blockchain yet.</p>
                ) : (
                  blockchainData.candidates.map((candidate) => (
                    <div key={candidate.id} className="data-item">
                      <div className="data-header">
                        <strong>ID {candidate.id}: {candidate.name}</strong>
                        <span>{candidate.votes} votes</span>
                      </div>
                      <div className="data-details">
                        {candidate.candidatePrivateKey && candidate.candidatePrivateKey !== "" && (
                          <div><strong>Private Key:</strong> <code className="signature">{candidate.candidatePrivateKey}</code></div>
                        )}
                        {candidate.publicKey && candidate.publicKey !== "0x0000000000000000000000000000000000000000" && (
                          <div><strong>Public Key:</strong> <code>{candidate.publicKey}</code></div>
                        )}
                        {candidate.messageHash && candidate.messageHash !== "0x0000000000000000000000000000000000000000000000000000000000000000" && (
                          <div><strong>Message Hash:</strong> <code className="hash">{candidate.messageHash}</code></div>
                        )}
                        {candidate.signature && candidate.signature !== "" && (
                          <div><strong>Signature:</strong> <code className="signature">{candidate.signature}</code></div>
                        )}
                        {candidate.timestamp && (
                          <div><strong>Timestamp:</strong> {new Date(candidate.timestamp * 1000).toLocaleString()}</div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="voting-status-data">
                <h4>Voting Status</h4>
                <p><strong>Status:</strong> {blockchainData.votingOpen ? "OPEN" : "CLOSED"}</p>
              </div>

              <button className="btn ghost" onClick={() => setBlockchainData(null)}>
                Close Blockchain Data
              </button>
            </div>
          </div>
        </section>
      )}

      {message && <div className="status">{message}</div>}

      {signatureDetails && (
        <div className="card signature-details">
          <h3>Signature Details - {signatureDetails.actionType}</h3>
          <div className="signature-info">
            <div className="info-row">
              <strong>Public Key (Address):</strong>
              <code>{signatureDetails.publicKey}</code>
            </div>
            <div className="info-row">
              <strong>Signer (Recovered Address):</strong>
              <code>{signatureDetails.signer}</code>
            </div>
            <div className="info-row">
              <strong>Message Hash:</strong>
              <code className="hash">{signatureDetails.messageHash}</code>
            </div>
            <div className="info-row">
              <strong>Hash Type:</strong>
              <code>Keccak-256 (SHA-3) - Ethereum Message Hash</code>
            </div>
            <div className="info-row">
              <strong>Signature:</strong>
              <code className="signature">{signatureDetails.signature}</code>
            </div>
            <div className="info-row">
              <strong>Signed Message:</strong>
              <div className="message-box">{signatureDetails.message}</div>
            </div>
            <div className="info-note">
              <strong>Note:</strong> Private keys are stored securely in MetaMask and cannot be accessed via the API for security reasons.
              The signature proves you control the private key associated with the public key (address) above.
            </div>
          </div>
          <button className="btn ghost" onClick={() => setSignatureDetails(null)}>
            Close Details
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
