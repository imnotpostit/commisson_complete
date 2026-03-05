// ==== Firebase 구성 및 초기화 ====
const firebaseConfig = {
    apiKey: "AIzaSyDfMdL6fYRGoLplCAmqahliohFZBT1-xP4",
    authDomain: "commission-tracker-c043c.firebaseapp.com",
    projectId: "commission-tracker-c043c",
    storageBucket: "commission-tracker-c043c.firebasestorage.app",
    messagingSenderId: "411873256529",
    appId: "1:411873256529:web:c9a64e525e356522090470"
};

// V8 Compat 방식으로 Firebase 초기화
firebase.initializeApp(firebaseConfig);
const db = firebase.firestore();

// ==== 전역 변수 설정 ====
// 커미션 단계별 정보 매핑
const stepInfo = {
    1: { title: "현재 '러프' 작업 중입니다.", desc: "전체적인 구도와 자세를 잡고 스케치를 진행 중입니다. 조만간 첫 번째 컨펌을 위해 러프본을 전달해 드릴 예정입니다." },
    2: { title: "현재 '컨펌' 진행 중입니다.", desc: "전달드린 러프본을 확인하시고, 수정이 필요하거나 요청하실 사항이 있다면 피드백 부탁드립니다. 확정되면 선화 작업에 돌입합니다." },
    3: { title: "현재 '선화' 작업 중입니다.", desc: "러프 스케치를 바탕으로 깔끔하게 라인을 따는 선화 작업을 진행 중입니다." },
    4: { title: "현재 '채색' 작업 중입니다.", desc: "선화 위에 밑색을 깔고 음영(명암)과 하이라이트를 넣는 채색 작업을 진행하고 있습니다. 거의 다 와갑니다!" },
    5: { title: "현재 '보정' 및 마무리 작업 중입니다.", desc: "최종적인 색감 보정이나 이펙트 추가, 디테일 마감 등 마지막 터치 중입니다. 곧 최종 완성본을 전달해 드리겠습니다." }
};

const totalSteps = 5;
let currentActiveStep = 1;

let isAdminAuthenticated = false; // 어드민 로그인 여부 상태
const ADMIN_PASSWORD = "ine1204!"; // 임시 어드민 비밀번호 (DB없이 구현)
let tempPaymentVerified = false; // 어드민 폼 임시 상태 저장용 변수
let queueList = []; // 대기열 데이터 배열

// Firestore 참조 세팅
const commissionDocRef = db.collection('commissionData').doc('mainInfo');
const queueCollectionRef = db.collection('queueList');

document.addEventListener('DOMContentLoaded', () => {
    // ==== 1. 초기/실시간 Firestore 커미션 정보 동기화 ====
    commissionDocRef.onSnapshot((doc) => {
        if (doc.exists) {
            const data = doc.data();

            // 데이터 렌더링 (클라이언트 헤더)
            document.getElementById('displayTitle').textContent = data.title || '새로운 커미션 준비중';
            document.getElementById('displayArtist').textContent = data.artist || '이네';
            document.getElementById('displayClient').textContent = data.client || '의뢰인 없음';

            // 날짜 포맷 (업데이트 시간)
            if (data.updatedAt) {
                const date = data.updatedAt.toDate();
                document.getElementById('displayDate').textContent = `${date.getFullYear()}. ${String(date.getMonth() + 1).padStart(2, '0')}. ${String(date.getDate()).padStart(2, '0')}`;
            }

            // 입금 뱃지 UI 업데이트
            const paymentBadgeDisplay = document.getElementById('paymentBadgeDisplay');
            if (data.isPaymentVerified) {
                paymentBadgeDisplay.className = 'payment-badge completed';
                paymentBadgeDisplay.innerHTML = '<i class="fas fa-check-circle"></i> 입금 확인 완료';
            } else {
                paymentBadgeDisplay.className = 'payment-badge pending';
                paymentBadgeDisplay.innerHTML = '<i class="fas fa-hourglass-half"></i> 입금 확인 대기';
            }

            // 단계 바 UI 업데이트 (애니메이션 동반)
            setStepUI(data.currentStep || 1);

            // [어드민 전용 화면 동기화] - 현재 폼이 비어있거나 남이 바꿨을 때 싱크
            document.getElementById('inputTitle').value = data.title || '';
            document.getElementById('inputArtist').value = data.artist || '';
            document.getElementById('inputClient').value = data.client || '';

            const paymentToggleCb = document.getElementById('paymentToggleCb');
            const paymentStatusLabel = document.getElementById('paymentStatusLabel');
            tempPaymentVerified = data.isPaymentVerified || false;
            paymentToggleCb.checked = tempPaymentVerified;

            if (tempPaymentVerified) {
                paymentStatusLabel.innerHTML = '<i class="fas fa-check-circle" style="color:var(--accent-color)"></i> 확인됨 (저장됨)';
                paymentStatusLabel.style.color = 'var(--text-main)';
            } else {
                paymentStatusLabel.innerHTML = '<i class="fas fa-hourglass-half"></i> 대기 (저장됨)';
                paymentStatusLabel.style.color = 'var(--text-muted)';
            }
        } else {
            // 문서가 아예 없으면 기본 세팅으로 문서 만들기
            commissionDocRef.set({
                title: "새로운 커미션 준비중",
                artist: "이네",
                client: "의뢰인 없음",
                isPaymentVerified: false,
                currentStep: 1,
                updatedAt: firebase.firestore.FieldValue.serverTimestamp()
            });
        }
    });

    // ==== 2. 실시간 Firestore 대기열 (Queue) 동기화 ====
    queueCollectionRef.orderBy('createdAt', 'asc').onSnapshot((querySnapshot) => {
        queueList = []; // 배열 비우기
        querySnapshot.forEach((doc) => {
            queueList.push({ id: doc.id, ...doc.data() });
        });
        // 화면 재랜더링
        renderQueue();
    });

    // 3. 뷰 토글 (클라이언트 뷰 + 큐 뷰 <-> 어드민 뷰)
    const adminToggleCb = document.getElementById('adminToggleCb');

    adminToggleCb.addEventListener('click', (e) => {
        // 이미 승인된 경우: 체크 해제(클라이언트 뷰) 및 체크(어드민 뷰)를 자유롭게 통과시킴
        if (isAdminAuthenticated) {
            switchView(e.target.checked);
            return;
        }

        // 인증되지 않은 상태에서 끄려고 하는 경우(이미 false)는 무시
        if (!e.target.checked) {
            switchView(false);
            return;
        }

        // 인증되지 않은 상태에서 켜려고 하는 경우 -> 못 켜게 막고 모달 호출
        e.preventDefault();
        openAuthModal();
    });

    const viewLabels = document.querySelectorAll('.view-label');
    if (viewLabels.length > 0) viewLabels[0].classList.add('active-label'); // 초기 라벨

    // 4. 정보 실시간 바인딩 제거 -> "저장하기" 버튼 클릭 시 일괄 반영으로 변경 (saveAdminChanges 함수 참조)

    // 5. 입금 상태 토글 (어드민 패널 내 체크박스 토글 UI 상태 업데이트)
    const paymentToggleCb = document.getElementById('paymentToggleCb');
    const paymentStatusLabel = document.getElementById('paymentStatusLabel');

    paymentToggleCb.addEventListener('change', (e) => {
        tempPaymentVerified = e.target.checked;

        if (tempPaymentVerified) {
            paymentStatusLabel.innerHTML = '<i class="fas fa-check-circle" style="color:var(--accent-color)"></i> 확인됨 (저장 대기)';
            paymentStatusLabel.style.color = 'var(--text-main)';
        } else {
            paymentStatusLabel.innerHTML = '<i class="fas fa-hourglass-half"></i> 대기 (저장 대기)';
            paymentStatusLabel.style.color = 'var(--text-muted)';
        }
    });

    // 6. 대기열(Queue) 로직
    const queueForm = document.getElementById('queueForm');
    queueForm.addEventListener('submit', (e) => {
        e.preventDefault(); // 폼 새로고침 막기

        const nicknameInput = document.getElementById('queueNickname');
        const isAnonymous = document.getElementById('queueAnonymous').checked;

        // 익명 체크 시 닉네임을 가림, 아니면 입력한 닉네임 사용
        const displayName = isAnonymous ? '익명 대기자' : nicknameInput.value;

        // 현재 시간 (예: 2026-03-04 14:30)
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const displayTime = `${year}-${month}-${day} ${hours}:${minutes}`;

        // 리스트에 추가 (isAnon과 함께 원래 입력한 닉네임인 realName도 저장)
        queueList.push({
            name: displayName,
            realName: nicknameInput.value,
            time: displayTime,
            isAnon: isAnonymous
        });

        // 폼 리셋 (입력칸 초기화)
        nicknameInput.value = '';
        document.getElementById('queueAnonymous').checked = false;

        // 화면업데이트
        renderQueue();
    });
});

// 전체 뷰 업데이트 함수 모음
function renderQueue() {
    renderClientQueue();
    renderAdminQueue();
}

// 클라이언트 뷰 대기열 UI 렌더링 함수
function renderClientQueue() {
    const listEl = document.getElementById('queueList');
    listEl.innerHTML = '';

    if (queueList.length === 0) {
        listEl.innerHTML = '<li class="queue-empty-msg">현재 대기 중인 커미션이 없습니다. 첫 번째로 신청해보세요!</li>';
    } else {
        queueList.forEach((item, index) => {
            const li = document.createElement('li');
            li.className = 'queue-item';

            // 보안/프라이버시를 위해 익명일 경우 아이콘 추가
            const iconHTML = item.isAnon ? '<i class="fas fa-user-secret" style="color:var(--text-muted); margin-right:5px;"></i>' : '';

            li.innerHTML = `
                <div class="queue-number">${index + 1}</div>
                <div class="queue-name">${iconHTML} ${item.name}</div>
                <div class="queue-date">${item.time}</div>
            `;
            listEl.appendChild(li);
        });
    }
}

// 어드민 뷰 전용 대기열 리스트 렌더링 함수 (익명 유저의 실제 이름 노출)
function renderAdminQueue() {
    const adminListEl = document.getElementById('adminQueueList');
    const adminCountEl = document.getElementById('adminQueueCount');

    if (!adminListEl) return;

    adminListEl.innerHTML = '';

    if (queueList.length === 0) {
        adminListEl.innerHTML = '<li class="queue-empty-msg">대기열이 비어있습니다.</li>';
    } else {
        queueList.forEach((item, index) => {
            const li = document.createElement('li');
            li.className = 'queue-item';

            // 어드민 전용: 익명인 경우 진짜 이름 뱃지 추가
            let displayNameHTML = item.name;
            if (item.isAnon) {
                displayNameHTML = `<i class="fas fa-user-secret" style="color:var(--text-muted); margin-right:5px;"></i> 익명 대기자 <span class="real-name-tag">(${item.realName})</span>`;
            }

            li.innerHTML = `
                <div class="queue-number">${index + 1}</div>
                <div class="queue-name">${displayNameHTML}</div>
                <div class="queue-date">${item.time}</div>
            `;
            adminListEl.appendChild(li);
        });
    }

    if (adminCountEl) {
        adminCountEl.textContent = queueList.length;
    }
}

// ==== 권한/뷰 전환 로직 ====

// 모달 열기
function openAuthModal() {
    const modal = document.getElementById('authModal');
    document.getElementById('adminPasswordInput').value = '';
    document.getElementById('authErrorMsg').style.display = 'none';
    modal.classList.add('show');
    document.getElementById('adminPasswordInput').focus();
}

// 모달 닫기
function closeAuthModal() {
    const modal = document.getElementById('authModal');
    modal.classList.remove('show');
}

// 어드민 비밀번호 검증
function verifyAdmin() {
    const pwdInput = document.getElementById('adminPasswordInput');
    const errorMsg = document.getElementById('authErrorMsg');
    const formDiv = document.getElementById('authFormDiv');

    if (pwdInput.value === ADMIN_PASSWORD) {
        // 성공
        isAdminAuthenticated = true;
        document.getElementById('adminToggleCb').checked = true; // 스위치 켬
        closeAuthModal();
        switchView(true);
    } else {
        // 실패 - 흔들림 효과
        errorMsg.style.display = 'block';
        formDiv.classList.remove('shake-anim');
        void formDiv.offsetWidth; // reflow
        formDiv.classList.add('shake-anim');
        pwdInput.focus();
    }
}

// 엔터키 지원
document.getElementById('adminPasswordInput').addEventListener('keypress', function (e) {
    if (e.key === 'Enter') {
        verifyAdmin();
    }
});

// 뷰 스위칭 핵심 함수
function switchView(isAdmin) {
    const clientView = document.getElementById('clientView');
    const queueView = document.getElementById('queueView');
    const adminView = document.getElementById('adminView');
    const viewLabels = document.querySelectorAll('.view-label');

    if (isAdmin) {
        clientView.style.display = 'none';
        queueView.style.display = 'none';
        adminView.style.display = 'block';
        viewLabels[0].classList.remove('active-label');
        viewLabels[1].classList.add('active-label');
    } else {
        adminView.style.display = 'none';
        clientView.style.display = 'block';
        queueView.style.display = 'block';
        viewLabels[1].classList.remove('active-label');
        viewLabels[0].classList.add('active-label');
    }
}

// ==== 어드민 기능 로직 (Firestore 쓰기) ====

// 기능 0: 어드민 폼 내용을 클라이언트 뷰에 "적용/저장"
async function saveAdminChanges() {
    const titleVal = document.getElementById('inputTitle').value || '제목 없음';
    const artistVal = document.getElementById('inputArtist').value || '알 수 없음';
    const clientVal = document.getElementById('inputClient').value || '알 수 없음';

    try {
        await commissionDocRef.update({
            title: titleVal,
            artist: artistVal,
            client: clientVal,
            isPaymentVerified: tempPaymentVerified,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        alert('변경사항이 성공적으로 적용되었습니다!');
    } catch (error) {
        console.error("저장 불가:", error);
        alert("데이터베이스 저장에 실패했습니다.");
    }
}

// 기능 1: 현재 커미션 완료하기 (초기화)
async function completeCommission() {
    if (!confirm('현재 작업을 완료 처리하고 메인을 초기화하시겠습니까?')) return;

    try {
        await commissionDocRef.update({
            title: "새로운 커미션 준비중",
            client: "의뢰인 없음",
            isPaymentVerified: false,
            currentStep: 1,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });
        alert('현재 커미션이 초기화되었습니다.');
    } catch (err) {
        console.error(err);
    }
}

// 기능 2: 대기열에서 다음 사람 불러오기
async function callNextInQueue() {
    if (queueList.length === 0) {
        alert('부를 수 있는 대기자가 없습니다!');
        return;
    }

    if (!confirm('대기열 1번 손님을 지금 작업 상태로 부르시겠습니까?\n대기 리스트에서는 영구 삭제됩니다.')) return;

    // 큐 배열 첫번째 (가장 오래된) 사람
    const nextClient = queueList[0];

    try {
        // 메인 데이터 업데이트
        await commissionDocRef.update({
            title: `${document.getElementById('inputArtist').value} 작가님 커미션 (진행중)`,
            client: nextClient.realName,
            isPaymentVerified: false,
            currentStep: 1,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        });

        // 뽑은 사람은 대기열 DB에서 삭제
        await queueCollectionRef.doc(nextClient.id).delete();

        alert(`[${nextClient.realName}]님을 다음 작업으로 무사히 세팅했습니다.`);
    } catch (err) {
        console.error(err);
        alert("대기자 호출 중 오류가 발생했습니다.");
    }
}

// 기능 3: 단계(Step) 클릭 시 바로 저장되게 하기 (DB 업데이트용)
function setStep(stepNum) {
    if (!isAdminAuthenticated) return; // 어드민 아니면 실행 안함

    commissionDocRef.update({
        currentStep: stepNum,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    }).catch(err => console.error(err));
}

// 화면 UI 변경만을 담당하는 순수 기능 (DB 데이터 감지 OnSnapshot 에서 호출됨)
function setStepUI(stepNum) {
    currentActiveStep = stepNum;
    const steps = document.querySelectorAll('.step');
    const progressBar = document.getElementById('progressBar');

    const progressPercentage = ((stepNum - 1) / (totalSteps - 1)) * 100;
    if (window.innerWidth <= 640) {
        progressBar.style.width = '100%';
        progressBar.style.height = `${progressPercentage}%`;
    } else {
        progressBar.style.height = '100%';
        progressBar.style.width = `${progressPercentage}%`;
    }

    steps.forEach((stepEl, index) => {
        const i = index + 1;
        stepEl.classList.remove('active', 'completed');
        if (i < stepNum) stepEl.classList.add('completed');
        else if (i === stepNum) stepEl.classList.add('active');
    });

    const detailBox = document.querySelector('.current-status-detail');
    if (detailBox) {
        detailBox.classList.remove('animate');
        void detailBox.offsetWidth;
        document.getElementById('statusHeading').textContent = stepInfo[stepNum].title;
        document.getElementById('statusDesc').textContent = stepInfo[stepNum].desc;
        detailBox.style.animation = 'none';
        setTimeout(() => detailBox.style.animation = 'fadeIn 0.5s ease-out forwards', 10);
    }

    const btns = document.querySelectorAll('.control-btn');
    if (btns.length > 0) {
        btns.forEach((btn, idx) => {
            if (idx + 1 === stepNum) {
                btn.style.background = 'rgba(139, 92, 246, 0.4)'; btn.style.borderColor = 'var(--primary-color)';
            } else {
                btn.style.background = ''; btn.style.borderColor = '';
            }
        });
    }
}

// 사이즈 리사이즈시 프로그래스바 렌더링 유지
window.addEventListener('resize', () => setStepUI(currentActiveStep));
