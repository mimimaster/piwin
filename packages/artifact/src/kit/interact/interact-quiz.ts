/**
 * Micro-quiz & progressive hint ladder renderer (`<figure data-piwin-quiz>`).
 */
export const ARTIFACT_INTERACT_QUIZ = String.raw`
INTERACT.quiz = function (figure, spec) {
  var stage = iStageOf(figure);
  var options = iArr(spec.options, 12).map(function (raw, idx) {
    var o = iObj(raw);
    return {
      key: o.key == null ? String.fromCharCode(65 + idx) : String(o.key),
      label: o.label == null ? '' : String(o.label),
      correct: o.correct === true,
      feedback: o.feedback == null ? '' : String(o.feedback)
    };
  });
  var hints = iArr(spec.hints, 10).map(function (h) { return String(h == null ? '' : h); });
  var chosen = null;
  var revealed = 0;

  if (spec.question) {
    var q = document.createElement('div');
    q.className = 'pi-quiz-q';
    q.textContent = String(spec.question);
    stage.appendChild(q);
  }

  var optsEl = null, fbEl = null;
  if (options.length) {
    optsEl = document.createElement('div');
    optsEl.className = 'pi-quiz-opts';
    optsEl.innerHTML = options.map(function (o, idx) {
      return '<button type="button" class="pi-quiz-opt" data-pi-opt="' + idx + '">' +
        '<span class="pi-opt-key">' + iEsc(o.key) + '</span>' +
        '<span class="pi-opt-lbl">' + iEsc(o.label) + '</span></button>';
    }).join('');
    fbEl = document.createElement('div');
    fbEl.className = 'pi-quiz-fb';
    fbEl.hidden = true;
    stage.appendChild(optsEl);
    stage.appendChild(fbEl);

    optsEl.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('button[data-pi-opt]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-pi-opt'));
      var pick = options[idx];
      if (!pick) return;
      chosen = pick;
      var buttons = optsEl.querySelectorAll('button[data-pi-opt]');
      for (var i = 0; i < buttons.length; i++) {
        var o = options[i];
        buttons[i].classList.remove('is-ok', 'is-risk');
        if (o.correct) buttons[i].classList.add('is-ok');
        else if (i === idx) buttons[i].classList.add('is-risk');
      }
      fbEl.hidden = false;
      fbEl.setAttribute('data-t', pick.correct ? 'ok' : 'risk');
      var prefix = pick.correct ? '答对了：' : ('错因定位（选了 ' + pick.key + '）：');
      fbEl.innerHTML = '<strong>' + iEsc(prefix) + '</strong>' + iEsc(pick.feedback || (pick.correct ? '思路准确。' : '再对照正确选项核对一下关键条件。'));
    });
  }

  if (hints.length) {
    var ladder = document.createElement('div');
    ladder.className = 'pi-hints';
    var head = document.createElement('div');
    head.className = 'pi-hints-hd';
    var title = document.createElement('span');
    title.textContent = '分层提示（按需揭晓）';
    var revBtn = document.createElement('button');
    revBtn.type = 'button';
    revBtn.className = 'pi-mini';
    function updateRevLabel() {
      revBtn.textContent = revealed < hints.length
        ? ('揭晓下一层提示 (' + revealed + '/' + hints.length + ')')
        : ('已全部揭晓 (' + hints.length + '/' + hints.length + ')');
      revBtn.disabled = revealed >= hints.length;
    }
    head.appendChild(title);
    head.appendChild(revBtn);
    ladder.appendChild(head);

    var stepEls = hints.map(function (text, idx) {
      var row = document.createElement('div');
      row.className = 'pi-hint is-locked';
      row.innerHTML = '<b>提示 ' + (idx + 1) + '：</b><span class="pi-hint-txt">' + iEsc(text) + '</span>';
      ladder.appendChild(row);
      return row;
    });
    revBtn.addEventListener('click', function () {
      if (revealed >= stepEls.length) return;
      stepEls[revealed].classList.remove('is-locked');
      revealed += 1;
      updateRevLabel();
    });
    updateRevLabel();
    stage.appendChild(ladder);
  }

  var askBar = iAskBar(spec.ask, function () {
    return {
      choice: chosen ? chosen.key : '',
      choiceLabel: chosen ? chosen.label : '',
      feedback: chosen ? chosen.feedback : ''
    };
  });
  if (askBar) stage.appendChild(askBar);
};
`;
