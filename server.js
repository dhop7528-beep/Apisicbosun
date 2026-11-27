
const express = require('express');
const axios = require('axios');
const cors = require('cors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());

// Link API lịch sử Sicbo Sunwin (100 phiên)
const HISTORY_SUNWIN_SICBO_URL = 'https://api.wsktnus8.net/v2/history/getLastResult?gameId=ktrng_3979&size=100&tableId=39791215743193&curPage=1';
const HISTORY_TX_URL = 'http://103.249.117.229:17227/api/68gb/vhtx';

/**
 * Lấy dữ liệu lịch sử Sicbo Sunwin và chuẩn hóa thứ tự từ cũ -> mới
 */
async function fetchSunwinSicboData() {
    try {
        const response = await axios.get(HISTORY_SUNWIN_SICBO_URL, {
            timeout: 10000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                'Accept': 'application/json'
            }
        });

        const rawList = response.data?.data?.resultList;
        if (!Array.isArray(rawList) || rawList.length === 0) {
            return { data: null, error: 'Dữ liệu resultList từ Sunwin trống hoặc sai cấu trúc.' };
        }

        // Chuẩn hóa từng phiên: tách số phiên từ "#2833648" -> 2833648
        const normalized = rawList.map(item => {
            const phienNum = Number(String(item.gameNum).replace(/[^0-9]/g, ''));
            const score = Number(item.score);
            const faces = Array.isArray(item.facesList) ? item.facesList.map(Number) : item.keyR.split('-').map(Number);
            const isTriple = (faces[0] === faces[1] && faces[1] === faces[2]) || Number(item.resultType) === 11;
            // Trong Sicbo chuẩn: 4-10 là Xỉu, 11-17 là Tài (3 và 18 là Bão)
            const resultText = score >= 11 ? 'Tài' : 'Xỉu';

            return {
                phien: phienNum,
                rawGameNum: item.gameNum,
                score,
                faces,
                dice: item.keyR || faces.join('-'),
                isTriple,
                result: resultText,
                char: score >= 11 ? 'T' : 'X',
                lastBonusCount: item.lastBonusCount || 0
            };
        });

        // Sắp xếp tăng dần theo số phiên (cũ -> mới)
        normalized.sort((a, b) => a.phien - b.phien);
        return { data: normalized, error: null };
    } catch (err) {
        return { data: null, error: `Lỗi kết nối API Sicbo Sunwin: ${err.message}` };
    }
}

/**
 * Thuật toán VIP cho bàn MD5 (/vanhoa)
 */
function analyzePatternVIP(history) {
    // Chuyển đổi kết quả sang dạng ký hiệu T (Tài) và X (Xỉu)
    const seq = history.map(item => item.result.trim().toLowerCase() === 'tài' ? 'T' : 'X');
    const sums = history.map(item => Number(item.sum));

    const n = seq.length;
    const lastItem = history[n - 1];
    const nextPhien = Number(lastItem.phien) + 1;

    // Chuỗi pattern 12 phiên gần nhất
    const recentPattern = seq.slice(-12).join('-');

    // Tính độ dài dây bệt hiện tại ở cuối chuỗi
    const currentChar = seq[n - 1];
    let streak = 0;
    for (let i = n - 1; i >= 0; i--) {
        if (seq[i] === currentChar) {
            streak++;
        } else {
            break;
        }
    }

    let predictionChar = currentChar;
    let confidence = 70.0;
    let reason = '';
    let strategy = '';

    // --- TẦNG 1: PHÂN TÍCH CẦU BỆT (STREAK >= 4) ---
    if (streak >= 4) {
        const last3Sums = sums.slice(-3);
        if (currentChar === 'T') {
            // Tài bệt nhưng điểm giảm dần về sát mốc 11 -> Dấu hiệu hụt hơi, bẻ cầu
            if (last3Sums[last3Sums.length - 1] <= 11 && last3Sums[0] > last3Sums[last3Sums.length - 1]) {
                predictionChar = 'X';
                confidence = 86.5;
                strategy = 'BẺ CẦU';
                reason = `Cầu bệt Tài dây ${streak} nhưng tổng điểm đang suy yếu về mốc biên (${last3Sums[last3Sums.length - 1]} điểm). Tín hiệu đảo chiều sang Xỉu cực cao.`;
            } else if (streak >= 7) {
                predictionChar = 'X';
                confidence = 89.0;
                strategy = 'BẺ CẦU';
                reason = `Cầu bệt Tài đã kéo dài tới ${streak} tay (chạm ngưỡng bão hòa). Thuật toán ưu tiên bẻ gãy chuỗi sang Xỉu.`;
            } else {
                predictionChar = 'T';
                confidence = 84.0;
                strategy = 'THEO CẦU';
                reason = `Cầu bệt Tài đang vào form đẹp (dây ${streak}), lực xúc xắc duy trì ổn định. Tiếp tục theo bệt.`;
            }
        } else {
            // Xỉu bệt nhưng điểm tăng dần lên sát mốc 10 -> Dấu hiệu đảo chiều sang Tài
            if (last3Sums[last3Sums.length - 1] >= 10 && last3Sums[0] < last3Sums[last3Sums.length - 1]) {
                predictionChar = 'T';
                confidence = 86.5;
                strategy = 'BẺ CẦU';
                reason = `Cầu bệt Xỉu dây ${streak} nhưng tổng điểm đang đẩy sát biên trên (${last3Sums[last3Sums.length - 1]} điểm). Khả năng cao bẻ sang Tài.`;
            } else if (streak >= 7) {
                predictionChar = 'T';
                confidence = 89.0;
                strategy = 'BẺ CẦU';
                reason = `Cầu bệt Xỉu đạt đỉnh ${streak} tay liên tiếp. Áp dụng quy tắc hồi quy xác suất để bẻ sang Tài.`;
            } else {
                predictionChar = 'X';
                confidence = 84.0;
                strategy = 'THEO CẦU';
                reason = `Đang chạy dây bệt Xỉu (${streak} phiên liên tiếp), nhịp cầu chưa có dấu hiệu hụt hơi. Đánh theo cầu.`;
            }
        }
    }
    // --- TẦNG 2: PHÂN TÍCH CẦU NGẮN & CẦU ĐỐI XỨNG (STREAK < 4) ---
    else if (n >= 4) {
        const tail4 = seq.slice(-4).join('');
        const tail5 = n >= 5 ? seq.slice(-5).join('') : '';

        // 1. Nhận diện Cầu 1-1 (T-X-T-X hoặc X-T-X-T)
        if (tail4 === 'TXTX' || tail4 === 'XTXT') {
            predictionChar = currentChar === 'X' ? 'T' : 'X';
            confidence = 85.5;
            strategy = 'THEO CẦU 1-1';
            reason = `Phát hiện nhịp cầu ngắn 1-1 (${seq.slice(-4).join('-')}) đang chạy rất đều. Tiếp tục bắt nhịp đảo luân phiên.`;
        }
        // 2. Nhận diện Cầu 2-2 (T-T-X-X hoặc X-X-T-T)
        else if (tail4 === 'TTXX' || tail4 === 'XXTT') {
            if (tail4 === 'TTXX') {
                predictionChar = 'T';
                reason = 'Hình thành cầu cặp 2-2 (T-T-X-X). Phiên tiếp theo mở đầu cặp Tài mới.';
            } else {
                predictionChar = 'X';
                reason = 'Hình thành cầu cặp 2-2 (X-X-T-T). Phiên tiếp theo mở đầu cặp Xỉu mới.';
            }
            confidence = 82.0;
            strategy = 'THEO CẦU 2-2';
        }
        // 3. Nhận diện Cầu 1-2-2 tiến lên 1-2-3
        else if (tail5 === 'TXXTT' || tail5 === 'XTTXX') {
            predictionChar = currentChar;
            confidence = 79.5;
            strategy = 'THEO CẦU 1-2-3';
            reason = `Cầu đang phát triển theo thế 1-2-2 (${seq.slice(-5).join('-')}), ưu tiên đánh thuận theo đà lên tay thứ 3.`;
        }
        // 4. Nhận diện Cầu 1-2-1
        else if (tail4 === 'TXXT' || tail4 === 'XTTX') {
            predictionChar = currentChar;
            confidence = 78.0;
            strategy = 'THEO NHỊP 1-2';
            reason = `Xuất hiện mẫu cầu ngắn 1-2-1 (${seq.slice(-4).join('-')}), dự đoán lặp lại vế đôi ở phiên kế tiếp.`;
        }
        // 5. Dây 3 tay liên tiếp
        else if (streak === 3) {
            predictionChar = currentChar;
            confidence = 77.5;
            strategy = 'THEO ĐÀ BỆT';
            reason = `Cầu đã đi được 3 tay ${currentChar === 'T' ? 'Tài' : 'Xỉu'} liên tiếp, dấu hiệu chớm hình thành cầu bệt. Đánh theo cầu.`;
        }
        // 6. Dây 2 tay liên tiếp -> Dựa vào lực điểm tổng để theo tay 3 hoặc bẻ về 2-1
        else if (streak === 2) {
            const lastSum = sums[n - 1];
            if ((currentChar === 'T' && lastSum >= 14) || (currentChar === 'X' && lastSum <= 7)) {
                predictionChar = currentChar;
                confidence = 76.5;
                strategy = 'THEO CẦU';
                reason = `Cầu đôi ${currentChar === 'T' ? 'Tài' : 'Xỉu'} có tổng điểm cực mạnh (${lastSum} điểm), lực cầu còn dư địa đi tiếp tay 3.`;
            } else {
                predictionChar = currentChar === 'T' ? 'X' : 'T';
                confidence = 75.0;
                strategy = 'BẺ NHỊP NGẮN';
                reason = `Cầu ngắn đi 2 tay với điểm số trung bình (${lastSum} điểm), dễ gãy sang cầu 2-1. Chốt bẻ ngược.`;
            }
        }
        // 7. Cầu biến động -> Tính trung bình động 5 phiên
        else {
            const recentSums = sums.slice(-5);
            const avgSum = recentSums.reduce((a, b) => a + b, 0) / recentSums.length;
            if (avgSum > 10.5) {
                predictionChar = 'X';
                reason = `Cầu ngắn đang biến động, trung bình điểm 5 phiên nghiêng mạnh về Tài (${avgSum.toFixed(1)}đ). Bắt nhịp cân bằng sang Xỉu.`;
            } else {
                predictionChar = 'T';
                reason = `Cầu ngắn đang biến động, trung bình điểm 5 phiên nghiêng về Xỉu (${avgSum.toFixed(1)}đ). Bắt nhịp cân bằng sang Tài.`;
            }
            confidence = 73.5;
            strategy = 'CÂN BẰNG ĐIỂM';
        }
    }
    // --- DỰ PHÒNG NẾU LỊCH SỬ TRẢ VỀ QUÁ ÍT (< 4 PHIÊN) ---
    else {
        predictionChar = currentChar === 'X' ? 'T' : 'X';
        confidence = 68.0;
        strategy = 'CẦU NGẮN';
        reason = 'Dữ liệu lịch sử ngắn, áp dụng thuật toán đảo chiều cơ bản dựa trên phiên liền kề.';
    }

    const dudoanText = predictionChar === 'T' ? 'Tài' : 'Xỉu';

    return {
        success: true,
        phiendudoan: nextPhien,
        dudoan: dudoanText,
        dotincay: `${confidence}%`,
        patten: recentPattern,
        chienthuat: strategy,
        lido: reason,
        phien_gan_nhat: {
            phien: lastItem.phien,
            ket_qua: lastItem.result,
            xuc_xac: lastItem.dice,
            tong: lastItem.sum
        }
    };
}

/**
 * THUẬT TOÁN VIP PHÂN TÍCH SICBO SUNWIN (100 PHIÊN) + DỰ ĐOÁN VỊ (4-10 / 11-17)
 * Hoàn toàn dựa trên thống kê chuỗi, động lượng điểm số và tần suất xúc xắc (0% random)
 */
function analyzeSunwinSicboVIP(history) {
    const n = history.length;
    const seq = history.map(h => h.char);
    const scores = history.map(h => h.score);
    const lastItem = history[n - 1];
    const nextPhien = lastItem.phien + 1;

    // Hiển thị pattern 16 phiên gần nhất
    const recentPattern = seq.slice(-16).join('-');

    // 1. Tính dây bệt hiện tại ở cuối chuỗi
    const currentChar = seq[n - 1];
    let streak = 0;
    for (let i = n - 1; i >= 0; i--) {
        if (seq[i] === currentChar) streak++;
        else break;
    }

    // 2. Gom nhóm các khối cầu (Blocks) trong 100 phiên để tìm quy luật bàn
    const blocks = [];
    let tmpChar = seq[0];
    let tmpLen = 1;
    for (let i = 1; i < n; i++) {
        if (seq[i] === tmpChar) {
            tmpLen++;
        } else {
            blocks.push({ char: tmpChar, len: tmpLen });
            tmpChar = seq[i];
            tmpLen = 1;
        }
    }
    blocks.push({ char: tmpChar, len: tmpLen });

    // Tìm độ dài bệt lớn nhất của Tài và Xỉu trong 100 phiên qua
    const maxTaiStreak = Math.max(...blocks.filter(b => b.char === 'T').map(b => b.len), 4);
    const maxXiuStreak = Math.max(...blocks.filter(b => b.char === 'X').map(b => b.len), 4);

    // 3. Thống kê 20 phiên gần nhất & toàn bộ 100 phiên
    const last20 = history.slice(-20);
    const tai20 = last20.filter(h => h.char === 'T').length;
    const xiu20 = last20.length - tai20;
    const last4Scores = scores.slice(-4);

    // Hệ thống chấm điểm trọng số (scoreWeight > 0: Tài, scoreWeight < 0: Xỉu)
    let scoreWeight = 0;
    let strategy = '';
    let reasons = [];

    // --- TẦNG 1: PHÂN TÍCH CẦU BỆT DÀI (STREAK >= 4) ---
    if (streak >= 4) {
        const maxLimit = currentChar === 'T' ? maxTaiStreak : maxXiuStreak;
        const recentAvg = last4Scores.reduce((a, b) => a + b, 0) / last4Scores.length;

        if (currentChar === 'X') {
            // Đang bệt Xỉu (ví dụ: dây 7 Xỉu liên tiếp 9-8-9-8-8-7-10)
            if (streak >= maxLimit && streak >= 6) {
                scoreWeight += 44;
                strategy = 'BẺ CẦU BỆT ĐỈNH';
                reasons.push(`Cầu bệt Xỉu đã kéo dài ${streak} tay (chạm ngưỡng đỉnh bàn ${maxLimit} tay) và phiên cuối đẩy lên mốc biên ${lastItem.score} điểm. Tín hiệu gãy cầu đảo sang Tài cực rõ.`);
            } else if (lastItem.score === 10 && scores[n - 2] <= 8) {
                scoreWeight += 36;
                strategy = 'BẺ CẦU CHẠM BIÊN';
                reasons.push(`Dây bệt Xỉu ${streak} tay nhưng điểm số vừa bật chạm trần 10 điểm (${lastItem.dice}), lực Xỉu đã tới hạn. Chốt bẻ sang Tài.`);
            } else if (recentAvg <= 8.2 && streak < 7) {
                scoreWeight -= 35;
                strategy = 'THEO BỆT XỈU';
                reasons.push(`Cầu bệt Xỉu dây ${streak} đang nén điểm rất sâu (trung bình ${recentAvg.toFixed(1)}đ), chưa có dấu hiệu bật biên. Tiếp tục theo bệt.`);
            } else {
                scoreWeight += 30;
                strategy = 'BẺ NHỊP HỒI QUY';
                reasons.push(`Chuỗi bệt Xỉu ${streak} phiên liên tiếp tạo áp lực hồi quy xác suất lớn, ưu tiên bắt nhịp đảo sang Tài.`);
            }
        } else {
            // Đang bệt Tài
            if (streak >= maxLimit && streak >= 6) {
                scoreWeight -= 44;
                strategy = 'BẺ CẦU BỆT ĐỈNH';
                reasons.push(`Cầu bệt Tài đã đạt ${streak} tay (ngang đỉnh lịch sử bàn ${maxLimit} tay), lực cầu bão hòa. Ưu tiên bẻ sang Xỉu.`);
            } else if (lastItem.score === 11 && scores[n - 2] >= 13) {
                scoreWeight -= 36;
                strategy = 'BẺ CẦU CHẠM BIÊN';
                reasons.push(`Dây bệt Tài ${streak} tay nhưng điểm vừa tụt sát đáy biên 11 điểm (${lastItem.dice}), dấu hiệu hụt hơi rõ rệt. Bẻ sang Xỉu.`);
            } else if (recentAvg >= 13.5 && streak < 7) {
                scoreWeight += 35;
                strategy = 'THEO BỆT TÀI';
                reasons.push(`Cầu bệt Tài dây ${streak} giữ biên độ điểm cao (trung bình ${recentAvg.toFixed(1)}đ), tiếp tục theo cầu.`);
            } else {
                scoreWeight -= 30;
                strategy = 'BẺ NHỊP HỒI QUY';
                reasons.push(`Chuỗi bệt Tài ${streak} phiên liên tiếp đã dư nhịp, thuật toán chốt bẻ sang Xỉu.`);
            }
        }
    }
    // --- TẦNG 2: PHÂN TÍCH CẦU 1-1 & CẦU NHỊP ĐẢO (STREAK === 1) ---
    else if (streak === 1) {
        let altCount = 0;
        for (let i = blocks.length - 1; i >= 0; i--) {
            if (blocks[i].len === 1) altCount++;
            else break;
        }

        if (altCount >= 4) {
            if (altCount >= 7) {
                scoreWeight += (currentChar === 'T' ? 34 : -34);
                strategy = 'BẺ CẦU 1-1 DÀI';
                reasons.push(`Nhịp cầu 1-1 đã chạy ${altCount} tay liên tiếp, dễ gãy thành cầu đôi ${currentChar === 'T' ? 'Tài' : 'Xỉu'}.`);
            } else {
                scoreWeight += (currentChar === 'T' ? -38 : 38);
                strategy = `THEO CẦU 1-1 (${altCount} TAY)`;
                reasons.push(`Cầu 1-1 đang chạy mượt (${altCount} nhịp luân phiên), tiếp tục bắt nhịp đảo sang ${currentChar === 'T' ? 'Xỉu' : 'Tài'}.`);
            }
        } else {
            const lastScore = lastItem.score;
            if ((currentChar === 'T' && lastScore >= 14) || (currentChar === 'X' && lastScore <= 7)) {
                scoreWeight += (currentChar === 'T' ? 28 : -28);
                strategy = 'THEO ĐÀ ĐẢO MẠNH';
                reasons.push(`Phiên vừa đảo sang ${currentChar === 'T' ? 'Tài' : 'Xỉu'} với lực điểm mạnh (${lastScore}đ), dễ kéo thêm tay thứ 2.`);
            } else {
                scoreWeight += (currentChar === 'T' ? -25 : 25);
                strategy = 'NHỊP ĐẢO NGẮN';
                reasons.push(`Phiên đảo chiều có điểm số sát biên (${lastScore}đ), xu hướng giật ngược lại ${currentChar === 'T' ? 'Xỉu' : 'Tài'}.`);
            }
        }
    }
    // --- TẦNG 3: CẦU ĐÔI (STREAK === 2) VÀ CẦU 3 (STREAK === 3) ---
    else {
        const prevBlock = blocks.length >= 2 ? blocks[blocks.length - 2] : null;
        if (streak === 2 && prevBlock && prevBlock.len === 2) {
            scoreWeight += (currentChar === 'T' ? -35 : 35);
            strategy = 'THEO CẦU CẶP 2-2';
            reasons.push(`Hình thành cầu cặp 2-2 chuẩn form, chốt mở đầu cặp ${currentChar === 'T' ? 'Xỉu' : 'Tài'} tiếp theo.`);
        } else if (streak === 3) {
            if ((currentChar === 'T' && lastItem.score <= 11) || (currentChar === 'X' && lastItem.score >= 10)) {
                scoreWeight += (currentChar === 'T' ? -32 : 32);
                strategy = 'BẺ CẦU 3-1';
                reasons.push(`Tay thứ 3 chạm ngưỡng biên (${lastItem.score}đ), lực cầu suy yếu, bẻ về cầu 3-1.`);
            } else {
                scoreWeight += (currentChar === 'T' ? 30 : -30);
                strategy = 'THEO BỆT LÊN TAY 4';
                reasons.push(`Dây 3 ${currentChar === 'T' ? 'Tài' : 'Xỉu'} giữ nhịp điểm đẹp (${lastItem.score}đ), đánh thuận lên tay 4.`);
            }
        } else {
            // streak === 2
            if ((currentChar === 'T' && lastItem.score >= 13) || (currentChar === 'X' && lastItem.score <= 8)) {
                scoreWeight += (currentChar === 'T' ? 27 : -27);
                strategy = 'THEO CẦU LÊN TAY 3';
                reasons.push(`Cầu đôi ${currentChar === 'T' ? 'Tài' : 'Xỉu'} có biên độ điểm sâu (${lastItem.score}đ), tiếp tục theo tay 3.`);
            } else {
                scoreWeight += (currentChar === 'T' ? -26 : 26);
                strategy = 'BẺ CẦU 2-1';
                reasons.push(`Cầu đôi điểm số trung tính (${lastItem.score}đ), dễ gãy nhịp sang 2-1.`);
            }
        }
    }

    // --- TẦNG 4: CÂN BẰNG XÁC SUẤT 20 PHIÊN & TÍN HIỆU BÃO ---
    if (xiu20 >= 13) {
        scoreWeight += 12;
        reasons.push(`Trong 20 phiên gần nhất Xỉu chiếm ưu thế áp đảo (${xiu20}/20), lực hút cân bằng về Tài.`);
    } else if (tai20 >= 13) {
        scoreWeight -= 12;
        reasons.push(`Trong 20 phiên gần nhất Tài chiếm ưu thế áp đảo (${tai20}/20), lực hút cân bằng về Xỉu.`);
    }

    if (lastItem.isTriple) {
        scoreWeight += (currentChar === 'T' ? -16 : 16);
        reasons.push(`Phiên vừa nổ Bão (${lastItem.dice}), xác suất đảo chiều phiên kế tiếp tăng mạnh.`);
    }

    // Chốt kết quả Tài / Xỉu (Tuyệt đối không random)
    const finalChar = scoreWeight >= 0 ? 'T' : 'X';
    const dudoanText = finalChar === 'T' ? 'Tài' : 'Xỉu';

    // Tính độ tin cậy từ 72.5% -> 93.0%
    let confidence = 71.0 + Math.abs(scoreWeight) * 0.4;
    if (confidence > 93.0) confidence = 93.0;
    if (confidence < 72.5) confidence = 72.5;
    confidence = Number(confidence.toFixed(1));

    // --- TẦNG 5: THUẬT TOÁN TÍNH VỊ ĐIỂM SICBO (4-10 CHO XỈU | 11-17 CHO TÀI) ---
    // Dựa trên tần suất xuất hiện thực tế trong 40 phiên gần nhất + trọng số hồi quy biên độ điểm
    const recent40 = history.slice(-40);
    const targetRange = finalChar === 'X' ? [4, 5, 6, 7, 8, 9, 10] : [11, 12, 13, 14, 15, 16, 17];

    const viScores = targetRange.map(val => {
        // 1. Tần suất xuất hiện trong 40 phiên gần nhất (càng ít ra gần đây -> điểm hồi quy càng cao)
        const countIn40 = recent40.filter(h => h.score === val).length;
        // Khoảng cách từ lần gần nhất vị này xuất hiện
        let gap = 40;
        for (let i = n - 1; i >= 0; i--) {
            if (scores[i] === val) {
                gap = n - 1 - i;
                break;
            }
        }

        // 2. Trọng số phân phối chuẩn xác suất 3 xúc xắc (các vị giữa 9,10,11,12 có nhiều tổ hợp nhất)
        const combinationWeight = {
            4: 3, 5: 6, 6: 10, 7: 15, 8: 21, 9: 25, 10: 27,
            11: 27, 12: 25, 13: 21, 14: 15, 15: 10, 16: 6, 17: 3
        }[val];

        // 3. Điểm động lượng từ phiên trước (tránh lặp y nguyên điểm số phiên vừa ra)
        const repeatPenalty = (val === lastItem.score) ? -18 : 0;

        // 4. Nếu vừa bẻ cầu từ dây bệt sâu, vị thường rơi vào vùng trung tâm (8-10 cho Xỉu, 11-13 cho Tài)
        const centerBonus = (finalChar === 'X' && val >= 8 && val <= 10) || (finalChar === 'T' && val >= 11 && val <= 13) ? 12 : 0;

        const totalRank = (combinationWeight * 1.5) + (gap * 1.2) - (countIn40 * 4) + repeatPenalty + centerBonus;
        return { vi: val, rank: totalRank };
    });

    // Sắp xếp giảm dần theo điểm thuật toán để lấy ra 3 vị sáng nhất (không random)
    viScores.sort((a, b) => b.rank - a.rank);
    const top3Vi = viScores.slice(0, 3).map(item => item.vi);

    return {
        success: true,
        phiendudoan: nextPhien,
        dudoan: dudoanText,
        vidu_doan: top3Vi,
        vi_chinh: top3Vi[0],
        dotincay: `${confidence}%`,
        patten: recentPattern,
        chienthuat: strategy,
        lido: reasons.join(' '),
        thong_ke_ban: {
            tong_phien_phan_tich: n,
            tai_20_phien: tai20,
            xiu_20_phien: xiu20,
            day_bet_hien_tai: `${streak} ${currentChar === 'T' ? 'Tài' : 'Xỉu'}`,
            dinh_bet_tai: maxTaiStreak,
            dinh_bet_xiu: maxXiuStreak
        },
        phien_gan_nhat: {
            phien: lastItem.phien,
            ket_qua: lastItem.result,
            xuc_xac: lastItem.dice,
            tong_vi: lastItem.score
        }
    };
}

// Route mặc định kiểm tra trạng thái server
app.get('/', (req, res) => {
    res.json({
        status: 'Online',
        endpoints: {
            sicbo_sunwin: '/vanhoa',
            tx_thuong: '/vhtx'
        },
        message: 'Hệ thống API Dự đoán Sicbo Sunwin & Tài Xỉu tự động đang hoạt động.'
    });
});

// Endpoint chính /vanhoa -> Chạy phân tích Sicbo Sunwin + Dự đoán Vị (4-10 / 11-17)
app.get('/vanhoa', async (req, res) => {
    const { data, error } = await fetchSunwinSicboData();
    if (error) {
        return res.status(500).json({
            success: false,
            message: error
        });
    }

    const result = analyzeSunwinSicboVIP(data);
    return res.json(result);
});

// Endpoint bàn Tài Xỉu thường (Thuật toán chuyên sâu 5 tầng)
app.get('/vhtx', async (req, res) => {
    const { data, error } = await fetchHistoryData(HISTORY_TX_URL);
    if (error) {
        return res.status(500).json({
            success: false,
            message: error
        });
    }

    const result = analyzePatternTXDeep(data);
    return res.json(result);
});

app.listen(PORT, () => {
    console.log(`Server đang chạy tại cổng ${PORT}`);
});
