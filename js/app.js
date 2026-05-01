// 5621 Share - P2P File Transfer Application
// Fixed WebRTC handshake with full ICE candidate exchange

let pc = null;
let dataChannel = null;
let receiveBuffer = [];
let receivedSize = 0;
let incomingFileInfo = null;
let activeTransfers = 0;
let currentScanner = null;
let pendingIceCandidates = []; // Store ICE candidates until remote description is set

const CHUNK_SIZE = 16384;
const config = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

// DOM Elements
const btnHost = document.getElementById('btn-host');
const btnClient = document.getElementById('btn-client');
const connectHostBtn = document.getElementById('connect-host-btn');
const copyHandshakeBtn = document.getElementById('copy-handshake-btn');
const endSessionBtn = document.getElementById('end-session-btn');
const sendMsgBtn = document.getElementById('send-msg-btn');
const fileInput = document.getElementById('file-input');
const dropZone = document.getElementById('drop-zone');
const remoteAnswer = document.getElementById('remote-answer');
const msgInput = document.getElementById('msg-input');
const roleSelection = document.getElementById('role-selection');
const setupZone = document.getElementById('setup-zone');
const linkedZone = document.getElementById('linked-zone');
const hostView = document.getElementById('host-view');
const clientView = document.getElementById('client-view');
const answerInputZone = document.getElementById('answer-input-zone');
const offerResponse = document.getElementById('offer-response');
const readerDiv = document.getElementById('reader');
const answerText = document.getElementById('answer-text');
const transfersContainer = document.getElementById('transfers');
const transferCountSpan = document.getElementById('transfer-count');
let emptyState = document.getElementById('empty-state');

// Helper Functions
function showToast(msg, isError = false) {
    const toast = document.getElementById('toast');
    toast.innerText = msg;
    toast.style.background = isError ? '#ef4444' : '#ffffff';
    toast.style.color = isError ? '#ffffff' : '#0f172a';
    toast.classList.remove('translate-y-24', 'opacity-0');
    setTimeout(() => toast.classList.add('translate-y-24', 'opacity-0'), 3000);
    setTimeout(() => {
        toast.style.background = '#ffffff';
        toast.style.color = '#0f172a';
    }, 3000);
}

function toggleViews(activeViewId) {
    roleSelection.classList.add('hidden');
    if (activeViewId === 'host-view') {
        hostView.classList.remove('hidden');
        clientView.classList.add('hidden');
    } else if (activeViewId === 'client-view') {
        clientView.classList.remove('hidden');
        hostView.classList.add('hidden');
    }
}

function updateActiveCount(delta) {
    activeTransfers += delta;
    if (activeTransfers < 0) activeTransfers = 0;
    transferCountSpan.innerText = `${activeTransfers} ACTIVE`;
    if (activeTransfers === 0) {
        setTimeout(() => {
            if (activeTransfers === 0 && emptyState) {
                emptyState.classList.remove('hidden');
            }
        }, 1000);
    } else {
        if (emptyState) emptyState.classList.add('hidden');
    }
}

function createTransferUI(name, type, size) {
    if (emptyState) emptyState.classList.add('hidden');
    const container = transfersContainer;
    const id = name.replace(/[^a-zA-Z0-9]/g, '-') + Date.now();
    const sizeMB = (size / (1024 * 1024)).toFixed(1);
    const sizeStr = sizeMB + ' MB';
    
    const html = `
        <div id="item-${id}" class="bg-white/5 p-5 rounded-2xl border border-white/5 animate-in slide-in-from-right-4 duration-300">
            <div class="flex justify-between items-start mb-3">
                <div class="flex items-center gap-3">
                    <div class="w-8 h-8 rounded-lg bg-slate-800 flex items-center justify-center text-xs">
                        <i class="fas ${type === 'sending' ? 'fa-arrow-up' : 'fa-arrow-down'} text-slate-400"></i>
                    </div>
                    <div>
                        <h5 class="text-xs font-bold truncate max-w-[150px]" title="${name}">${name.length > 20 ? name.substring(0, 18) + '...' : name}</h5>
                        <p class="text-[9px] text-slate-500 font-bold">${sizeStr}</p>
                    </div>
                </div>
                <span class="text-[9px] font-black tracking-widest text-emerald-500 uppercase status-badge">${type}</span>
            </div>
            <div class="progress-container"><div id="bar-${id}" class="progress-fill"></div></div>
        </div>
    `;
    container.insertAdjacentHTML('afterbegin', html);
    return id;
}

function updateTransferUI(name, progress) {
    const elements = document.querySelectorAll('[id^="item-"]');
    for (let el of elements) {
        const titleEl = el.querySelector('h5');
        if (titleEl && titleEl.getAttribute('title') === name) {
            const bar = el.querySelector('.progress-fill');
            if (bar) bar.style.width = progress + '%';
            break;
        }
    }
}

function finalizeReceivedFile() {
    const received = new Blob(receiveBuffer);
    const url = URL.createObjectURL(received);
    const a = document.createElement('a');
    a.href = url;
    a.download = incomingFileInfo.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    
    showToast(`✅ Received: ${incomingFileInfo.name}`);
    
    const elements = document.querySelectorAll('.status-badge');
    for (let badge of elements) {
        if (badge.closest('.bg-white/5') && badge.innerText.toLowerCase() === 'receiving') {
            badge.innerText = "COMPLETE";
            badge.classList.remove('text-emerald-500');
            badge.classList.add('text-indigo-400');
            break;
        }
    }
    
    receiveBuffer = [];
    incomingFileInfo = null;
    updateActiveCount(-1);
}

// Data Channel Setup
function setupDataChannel(channel) {
    dataChannel = channel;
    dataChannel.binaryType = 'arraybuffer';
    
    dataChannel.onopen = () => {
        showToast("🔗 Device Link Established!");
        setupZone.classList.add('hidden');
        linkedZone.classList.remove('hidden');
    };
    
    dataChannel.onclose = () => {
        showToast("🔌 Connection closed", true);
    };
    
    dataChannel.onerror = (err) => {
        console.error("DataChannel error:", err);
        showToast("Connection error", true);
    };
    
    dataChannel.onmessage = (e) => {
        if (typeof e.data === 'string') {
            try {
                const msg = JSON.parse(e.data);
                if (msg.type === 'file-start') {
                    incomingFileInfo = msg;
                    receiveBuffer = [];
                    receivedSize = 0;
                    createTransferUI(msg.name, 'receiving', msg.size);
                    updateActiveCount(1);
                } else if (msg.type === 'chat') {
                    showToast(`💬 Peer: ${msg.text}`);
                }
            } catch (err) {
                console.warn("Non-JSON string received");
            }
        } else {
            if (incomingFileInfo) {
                receiveBuffer.push(e.data);
                receivedSize += e.data.byteLength;
                const progress = (receivedSize / incomingFileInfo.size) * 100;
                updateTransferUI(incomingFileInfo.name, progress);
                
                if (receivedSize === incomingFileInfo.size) {
                    finalizeReceivedFile();
                }
            }
        }
    };
}

// Send file chunks
function sendFile(file) {
    if (!dataChannel || dataChannel.readyState !== 'open') {
        showToast("Connection not ready", true);
        return false;
    }
    
    createTransferUI(file.name, 'sending', file.size);
    updateActiveCount(1);
    
    dataChannel.send(JSON.stringify({
        type: 'file-start',
        name: file.name,
        size: file.size
    }));
    
    let offset = 0;
    
    function sendNextChunk() {
        if (!dataChannel || dataChannel.readyState !== 'open') {
            showToast("Transfer interrupted", true);
            updateActiveCount(-1);
            return;
        }
        
        const slice = file.slice(offset, offset + CHUNK_SIZE);
        const reader = new FileReader();
        
        reader.onload = (e) => {
            if (dataChannel.readyState === 'open') {
                try {
                    dataChannel.send(e.target.result);
                    offset += e.target.result.byteLength;
                    const progress = (offset / file.size) * 100;
                    updateTransferUI(file.name, progress);
                    
                    if (offset < file.size) {
                        sendNextChunk();
                    } else {
                        showToast(`✅ Sent: ${file.name}`);
                        updateActiveCount(-1);
                        const elements = document.querySelectorAll('.status-badge');
                        for (let badge of elements) {
                            if (badge.closest('.bg-white/5') && badge.innerText.toLowerCase() === 'sending') {
                                badge.innerText = "COMPLETE";
                                badge.classList.remove('text-emerald-500');
                                badge.classList.add('text-indigo-400');
                                break;
                            }
                        }
                    }
                } catch (err) {
                    console.error("Send error:", err);
                    showToast("Error sending data", true);
                }
            }
        };
        
        reader.onerror = () => {
            showToast("Error reading file chunk", true);
            updateActiveCount(-1);
        };
        
        reader.readAsArrayBuffer(slice);
    }
    
    sendNextChunk();
    return true;
}

// HOST MODE - Creates offer and QR code
async function initHost() {
    showToast("Setting up host...");
    
    if (pc) {
        if (dataChannel) dataChannel.close();
        pc.close();
    }
    
    pendingIceCandidates = [];
    pc = new RTCPeerConnection(config);
    
    // Create data channel
    dataChannel = pc.createDataChannel("5621-pipe");
    setupDataChannel(dataChannel);
    
    // Collect ICE candidates
    pc.onicecandidate = (event) => {
        if (event.candidate) {
            pendingIceCandidates.push(event.candidate);
        } else {
            // ICE gathering complete - create full offer with all candidates
            const fullOffer = {
                type: pc.localDescription.type,
                sdp: pc.localDescription.sdp,
                candidates: pendingIceCandidates.map(c => c.candidate)
            };
            
            const offerJSON = JSON.stringify(fullOffer);
            const offerBase64 = btoa(offerJSON);
            
            // Generate QR code
            const qrContainer = document.getElementById("qrcode");
            qrContainer.innerHTML = "";
            
            new QRCode(qrContainer, {
                text: offerBase64,
                width: 220,
                height: 220,
                colorDark: "#000000",
                colorLight: "#ffffff",
                correctLevel: QRCode.CorrectLevel.H
            });
            
            answerInputZone.classList.remove('hidden');
            showToast("QR code ready! Scan with other device");
            console.log("QR Code generated, length:", offerBase64.length);
        }
    };
    
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    toggleViews('host-view');
}

// CLIENT MODE - Scans QR and creates answer
async function initClient() {
    showToast("Starting camera...");
    
    if (currentScanner) {
        try {
            await currentScanner.stop();
        } catch(e) {}
        currentScanner = null;
    }
    
    if (pc) {
        pc.close();
        pc = null;
    }
    
    pc = new RTCPeerConnection(config);
    pendingIceCandidates = [];
    
    pc.ondatachannel = (e) => setupDataChannel(e.channel);
    
    pc.onicecandidate = (event) => {
        if (event.candidate) {
            pendingIceCandidates.push(event.candidate);
        } else if (pc.remoteDescription) {
            // ICE complete - create full answer with all candidates
            const fullAnswer = {
                type: pc.localDescription.type,
                sdp: pc.localDescription.sdp,
                candidates: pendingIceCandidates.map(c => c.candidate)
            };
            
            const answerJSON = JSON.stringify(fullAnswer);
            const answerBase64 = btoa(answerJSON);
            answerText.value = answerBase64;
            readerDiv.classList.add('hidden');
            offerResponse.classList.remove('hidden');
            showToast("Handshake ready! Copy code to host.");
        }
    };
    
    toggleViews('client-view');
    readerDiv.classList.remove('hidden');
    offerResponse.classList.add('hidden');
    answerText.value = "";
    
    const readerElement = document.getElementById("reader");
    readerElement.innerHTML = "";
    
    const scanner = new Html5Qrcode("reader");
    currentScanner = scanner;
    
    try {
        await scanner.start(
            { facingMode: "environment" },
            {
                fps: 10,
                qrbox: { width: 250, height: 250 },
                aspectRatio: 1.0
            },
            async (decodedText) => {
                showToast("QR detected! Processing...");
                
                if (currentScanner) {
                    await scanner.stop();
                    currentScanner = null;
                }
                
                try {
                    const offerJSON = atob(decodedText);
                    const fullOffer = JSON.parse(offerJSON);
                    
                    // Create a proper RTCSessionDescription
                    const offer = new RTCSessionDescription({
                        type: 'offer',
                        sdp: fullOffer.sdp
                    });
                    
                    await pc.setRemoteDescription(offer);
                    
                    // Add ICE candidates
                    if (fullOffer.candidates && fullOffer.candidates.length) {
                        for (const candidateStr of fullOffer.candidates) {
                            try {
                                const candidate = new RTCIceCandidate({ candidate: candidateStr, sdpMLineIndex: 0 });
                                await pc.addIceCandidate(candidate);
                            } catch(e) {
                                console.warn("Failed to add candidate:", e);
                            }
                        }
                    }
                    
                    const answer = await pc.createAnswer();
                    await pc.setLocalDescription(answer);
                    
                } catch (err) {
                    console.error("QR parse error:", err);
                    showToast("Invalid QR code", true);
                    setTimeout(() => {
                        if (confirm("QR scan failed. Try again?")) {
                            location.reload();
                        }
                    }, 1500);
                }
            },
            (errorMessage) => {
                // Silent fail - normal when scanning
            }
        );
    } catch (err) {
        console.error("Camera start error:", err);
        showToast("Cannot access camera. Check permissions.", true);
    }
}

// CONNECT HOST - Pastes answer from client
async function connectHost() {
    const answerStr = remoteAnswer.value.trim();
    if (!answerStr) {
        showToast("Please paste the response code", true);
        return;
    }
    
    try {
        const answerJSON = atob(answerStr);
        const fullAnswer = JSON.parse(answerJSON);
        
        const answer = new RTCSessionDescription({
            type: 'answer',
            sdp: fullAnswer.sdp
        });
        
        await pc.setRemoteDescription(answer);
        
        // Add ICE candidates from client
        if (fullAnswer.candidates && fullAnswer.candidates.length) {
            for (const candidateStr of fullAnswer.candidates) {
                try {
                    const candidate = new RTCIceCandidate({ candidate: candidateStr, sdpMLineIndex: 0 });
                    await pc.addIceCandidate(candidate);
                } catch(e) {
                    console.warn("Failed to add candidate:", e);
                }
            }
        }
        
        showToast("Connection established!");
    } catch (e) {
        console.error(e);
        showToast("Invalid handshake code", true);
    }
}

// Copy handshake to clipboard
function copyHandshake() {
    if (answerText && answerText.value) {
        answerText.select();
        document.execCommand("copy");
        showToast("Copied to clipboard!");
        answerText.setSelectionRange(0, answerText.value.length);
    } else {
        showToast("No handshake code available", true);
    }
}

// Send chat message
function sendText() {
    const text = msgInput.value.trim();
    if (text && dataChannel && dataChannel.readyState === 'open') {
        dataChannel.send(JSON.stringify({ type: 'chat', text: text }));
        showToast(`💬 You: ${text.length > 30 ? text.substring(0, 27) + '...' : text}`);
        msgInput.value = '';
    } else if (!dataChannel || dataChannel.readyState !== 'open') {
        showToast("Connection not active", true);
    }
}

// End session and reset
function endSession() {
    if (dataChannel) {
        dataChannel.close();
        dataChannel = null;
    }
    if (pc) {
        pc.close();
        pc = null;
    }
    if (currentScanner) {
        currentScanner.stop().catch(console.warn);
        currentScanner = null;
    }
    
    linkedZone.classList.add('hidden');
    setupZone.classList.remove('hidden');
    roleSelection.classList.remove('hidden');
    hostView.classList.add('hidden');
    clientView.classList.add('hidden');
    answerInputZone.classList.add('hidden');
    offerResponse.classList.add('hidden');
    readerDiv.classList.remove('hidden');
    
    transfersContainer.innerHTML = '<div id="empty-state" class="text-center py-6"><p class="text-xs text-slate-600 italic">No active transfers</p></div>';
    emptyState = document.getElementById('empty-state');
    activeTransfers = 0;
    transferCountSpan.innerText = "0 ACTIVE";
    receiveBuffer = [];
    incomingFileInfo = null;
    
    showToast("Session ended");
}

// File selection handler
function handleFileSelect(file) {
    if (!file) return;
    if (dataChannel && dataChannel.readyState === 'open') {
        sendFile(file);
    } else {
        showToast("Waiting for connection...", true);
    }
}

// Setup drag & drop
function setupDragDrop() {
    const zone = dropZone;
    if (!zone) return;
    
    zone.addEventListener('dragover', (e) => {
        e.preventDefault();
        zone.classList.add('border-emerald-500/40', 'bg-emerald-500/5');
    });
    
    zone.addEventListener('dragleave', () => {
        zone.classList.remove('border-emerald-500/40', 'bg-emerald-500/5');
    });
    
    zone.addEventListener('drop', (e) => {
        e.preventDefault();
        zone.classList.remove('border-emerald-500/40', 'bg-emerald-500/5');
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            handleFileSelect(files[0]);
        }
    });
}

// Event Listeners
btnHost.addEventListener('click', initHost);
btnClient.addEventListener('click', initClient);
connectHostBtn.addEventListener('click', connectHost);
copyHandshakeBtn.addEventListener('click', copyHandshake);
endSessionBtn.addEventListener('click', endSession);
sendMsgBtn.addEventListener('click', sendText);
msgInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') sendText();
});
fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) handleFileSelect(e.target.files[0]);
    fileInput.value = '';
});

// Initialize drag & drop
setupDragDrop();

// Cleanup
window.addEventListener('beforeunload', () => {
    if (dataChannel) dataChannel.close();
    if (pc) pc.close();
    if (currentScanner) currentScanner?.stop().catch(console.warn);
});