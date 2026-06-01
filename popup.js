// popup.js
document.addEventListener('DOMContentLoaded', () => {
  const crawlBtn = document.getElementById('crawlBtn');
  const scheduleBtn = document.getElementById('scheduleBtn');
  const cancelScheduleBtn = document.getElementById('cancelScheduleBtn');
  const timeInput = document.getElementById('timeInput');
  const daysInput = document.getElementById('daysInput');
  const status = document.getElementById('status');

  crawlBtn.addEventListener('click', () => {
    status.textContent = '巡回を開始しました。バックグラウンドで処理中です。';
    chrome.runtime.sendMessage({ action: 'startCrawl' }, response => {
      if (chrome.runtime.lastError) {
        status.textContent = '送信に失敗しました: ' + chrome.runtime.lastError.message;
      } else {
        status.textContent = '巡回を開始しました。バックグラウンドで処理中です。';
      }
    });
  });

  scheduleBtn.addEventListener('click', () => {
    const timeValue = timeInput.value;
    const daysValue = Math.max(1, Number(daysInput.value) || 1);
    if (!timeValue) {
      status.textContent = '有効な時刻を指定してください。';
      return;
    }
    chrome.runtime.sendMessage({ action: 'setSchedule', time: timeValue, days: daysValue }, response => {
      if (chrome.runtime.lastError) {
        status.textContent = '設定に失敗しました: ' + chrome.runtime.lastError.message;
      } else if (response?.success) {
        const intervalText = daysValue === 1 ? '毎日' : `${daysValue}日ごと`;
        status.textContent = `自動実行を${intervalText} ${timeValue} に設定しました。`;
      } else {
        status.textContent = response?.message || '自動実行の設定に失敗しました。';
      }
    });
  });

  cancelScheduleBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ action: 'clearSchedule' }, response => {
      if (chrome.runtime.lastError) {
        status.textContent = '解除に失敗しました: ' + chrome.runtime.lastError.message;
      } else if (response?.success) {
        status.textContent = '自動実行を解除しました。';
      } else {
        status.textContent = '自動実行の解除に失敗しました。';
      }
    });
  });
});