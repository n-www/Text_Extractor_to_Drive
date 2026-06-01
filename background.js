const TARGET_URLS = [
  "https://sites.google.com/type.jp/fellow-wiki/home",
  "https://sites.google.com/type.jp/fellow-wiki/mk%E8%A1%8C%E5%8B%95%E6%96%B9%E9%87%9D",
  "https://sites.google.com/type.jp/fellow-wiki/%E7%A4%BE%E5%86%85%E8%AA%AC%E6%98%8E%E3%83%9E%E3%83%8B%E3%83%A5%E3%82%A2%E3%83%AB%E7%AD%89",
  "https://sites.google.com/type.jp/fellow-wiki/%E5%B0%B1%E6%A5%AD%E8%A6%8F%E5%89%87%E8%A4%92%E7%AB%A0%E7%AD%89",
  "https://sites.google.com/type.jp/fellow-wiki/%E3%83%AF%E3%82%A4%E3%82%AD%E3%82%AD%E3%83%87%E3%83%BC"
];

const MAX_CONCURRENT_TABS = 3;
const TAB_LOAD_TIMEOUT_MS = 12000;
const DRIVE_FOLDER_ID = '1crLuYwxY1JZKWkgjLgNw13N_u6YYqFPK';

chrome.runtime.onInstalled.addListener(() => {
  console.log('Extension installed: background worker ready');
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'startCrawl') {
    startCrawl().catch(error => console.error('startCrawl error:', error));
    sendResponse({ success: true });
    return true;
  }

  if (message.action === 'setSchedule') {
    const timeValue = String(message.time || '').trim();
    const daysValue = Math.max(1, Number(message.days) || 1);
    const nextRun = getNextScheduledTime(timeValue, daysValue);
    if (nextRun == null) {
      sendResponse({ success: false, message: '有効な時刻を指定してください。' });
      return true;
    }
    const periodMinutes = daysValue * 1440;
    chrome.alarms.create('scheduledCrawl', { when: nextRun, periodInMinutes: periodMinutes });
    const intervalText = daysValue === 1 ? '毎日' : `${daysValue}日ごと`;
    sendResponse({ success: true, message: `自動実行を${intervalText} ${timeValue} に設定しました。` });
    return true;
  }

  if (message.action === 'clearSchedule') {
    chrome.alarms.clear('scheduledCrawl', wasCleared => {
      sendResponse({ success: wasCleared });
    });
    return true;
  }
});

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'scheduledCrawl') {
    console.log('Scheduled crawl started');
    startCrawl().catch(error => console.error('Scheduled crawl error:', error));
  }
});

async function startCrawl() {
  console.log('Crawl started');
  const rootUrls = Array.from(new Set(TARGET_URLS));
  const visited = new Set();

  const rootResults = await processUrls(rootUrls, visited, '');
  const childUrls = rootResults.flatMap(result => result?.links?.map(link => link.url) || []);
  const childQueue = Array.from(new Set(childUrls)).filter(url => !visited.has(url));

  await processUrls(childQueue, visited, 'Child_');
  console.log('Crawl finished');
}

async function processUrls(urls, visited, titlePrefix) {
  const toProcess = urls.filter(url => !visited.has(url));
  const results = [];
  let nextIndex = 0;
  const activeTasks = [];

  const enqueue = () => {
    while (activeTasks.length < MAX_CONCURRENT_TABS && nextIndex < toProcess.length) {
      const url = toProcess[nextIndex++];
      visited.add(url);
      const task = crawlSinglePage(url)
        .then(async data => {
          if (!data) return;
          const fileName = `${titlePrefix}${sanitizeFileName(data.title)}.md`;
          const content = `# ${data.title}\n\n${data.text}`;
          await uploadToDrive(fileName, content);
          results.push(data);
        })
        .catch(error => {
          console.error('crawlSinglePage failed for', url, error);
        })
        .finally(() => {
          const index = activeTasks.indexOf(task);
          if (index >= 0) activeTasks.splice(index, 1);
        });
      activeTasks.push(task);
    }
  };

  enqueue();
  while (activeTasks.length > 0) {
    await Promise.race(activeTasks);
    enqueue();
  }

  return results;
}

async function crawlSinglePage(url) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForTabLoaded(tab.id, TAB_LOAD_TIMEOUT_MS);
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractPageData
    });
    return result?.result ?? null;
  } catch (error) {
    console.error('crawlSinglePage error:', url, error);
    return null;
  } finally {
    if (tab?.id) {
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

function extractPageData() {
  // 本文テキストを取得（リンクはMarkdown形式に変換）
  const bodyClone = document.body.cloneNode(true);
  
  // body内のすべての<a>タグをMarkdownリンクに変換
  bodyClone.querySelectorAll('a').forEach(a => {
    const text = a.textContent?.trim() || '';
    const url = a.href;
    if (text && url) {
      const markdownLink = `[${text}](${url})`;
      const textNode = document.createTextNode(markdownLink);
      a.parentNode.replaceChild(textNode, a);
    }
  });
  
  const textWithLinks = bodyClone.innerText || '';

  // リンクデータの取得（重複排除済み）
  const linkData = Array.from(document.querySelectorAll('a'))
    .map(a => ({
      text: a.textContent?.trim() || '',
      url: a.href
    }))
    .filter(item => item.url.startsWith(window.location.origin) && item.text)
    .filter((item, index, self) => 
      index === self.findIndex(t => t.text === item.text && t.url === item.url)
    );

  const externalLinks = linkData.filter(item => !item.url.includes('#'));

  return {
    title: document.title || 'untitled',
    text: textWithLinks,
    links: linkData,
    externalLinks: externalLinks
  };
}

function waitForTabLoaded(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Tab load timeout'));
    }, timeoutMs);

    const listener = (updatedTabId, info) => {
      if (updatedTabId !== tabId) return;
      if (info.status === 'complete') {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);
  });
}

function sanitizeFileName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'untitled';
}

async function uploadToDrive(fileName, content) {
  const token = await getAuthToken();
  const query = `name='${fileName.replace(/'/g, "\\'")}' and '${DRIVE_FOLDER_ID}' in parents and trashed=false`;
  const searchResponse = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  const searchResult = await searchResponse.json();
  const existingFile = Array.isArray(searchResult.files) && searchResult.files.length > 0 ? searchResult.files[0] : null;

  let url = 'https://www.googleapis.com/upload/drive/v3/files';
  let method = 'POST';
  let metadata = { name: fileName, mimeType: 'text/plain', parents: [DRIVE_FOLDER_ID] };

  if (existingFile) {
    url = `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}`;
    method = 'PATCH';
    metadata = { name: fileName, mimeType: 'text/plain' };
  }

  const formData = new FormData();
  formData.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  formData.append('file', new Blob([content], { type: 'text/plain' }));

  const response = await fetch(`${url}?uploadType=multipart`, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    body: formData
  });

  if (!response.ok) {
    throw new Error(`Drive upload failed: ${response.status} ${await response.text()}`);
  }
}

function getAuthToken() {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: true }, token => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(token);
      }
    });
  });
}

function getNextScheduledTime(timeValue, days) {
  const [hourStr, minuteStr] = String(timeValue).split(':');
  const hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + days);
  }
  return target.getTime();
}
