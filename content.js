(function() {
  if (window.hasPinyinMakerRun) {
    return;
  }
  window.hasPinyinMakerRun = true;

  const hanziRegex = /[\u4E00-\u9FFF]/;
  const { pinyin } = pinyinPro; 

  function walk(node) {
    // 1. 텍스트 노드 처리 (수정 없음)
    if (node.nodeType === 3) {
      const text = node.nodeValue;
      
      if (hanziRegex.test(text)) {
        const segments = pinyin(text, { segment: true, type: 'all' });
        const fragment = document.createDocumentFragment();

        segments.forEach(seg => {
          if (seg.isZh) {
            const ruby = document.createElement('ruby');
            ruby.appendChild(document.createTextNode(seg.origin));
            const rt = document.createElement('rt');
            rt.textContent = seg.pinyin;
            ruby.appendChild(rt);
            fragment.appendChild(ruby);
          } else {
            fragment.appendChild(document.createTextNode(seg.origin));
          }
        });

        if (node.parentNode) {
          node.parentNode.replaceChild(fragment, node);
        }
      }
    } 
    // ⭐️ [수정된 부분] ⭐️
    // 순회에서 제외할 태그 및 속성을 더 많이 추가합니다.
    else if (node.nodeType === 1 && 
             node.nodeName !== 'SCRIPT' &&       // 스크립트
             node.nodeName !== 'STYLE' &&        // 스타일
             node.nodeName !== 'RT' &&           // 이미 처리된 병음
             node.nodeName !== 'RUBY' &&         // 이미 처리된 병음
             node.nodeName !== 'CODE' &&         // 코드 블록
             node.nodeName !== 'PRE' &&          // 코드 블록
             !node.isContentEditable &&          // 텍스트 에디터 영역
             node.getAttribute('role') !== 'log' // 채팅 로그 (ChatGPT 해당)
            ) { 
      
      // 자식 노드 순회
      for (let i = 0; i < node.childNodes.length; i++) {
        walk(node.childNodes[i]);
      }
    }
  }

  // 7. <body> 태그부터 순회 시작
  walk(document.body);

})();