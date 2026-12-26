/* Forno Marejá — interações leves, sem dependências externas */
(function () {
  'use strict';

  /* ---------- Cabeçalho com sombra e botão flutuante ao rolar ---------- */
  var header = document.querySelector('.site-header');
  var whatsappFlutuante = document.querySelector('.whatsapp-float');

  var atualizarAoRolar = function () {
    var posicao = window.scrollY || window.pageYOffset || 0;

    if (header) {
      header.classList.toggle('is-scrolled', posicao > 8);
    }

    if (whatsappFlutuante) {
      whatsappFlutuante.classList.toggle('is-visible', posicao > 360);
    }
  };

  atualizarAoRolar();
  window.addEventListener('scroll', atualizarAoRolar, { passive: true });

  /* ---------- Menu mobile ---------- */
  var toggle = document.querySelector('.nav-toggle');
  var menu = document.getElementById('menu-mobile');

  if (toggle && menu) {
    var closeBtn = menu.querySelector('.mobile-menu__close');
    var focoAnterior = null;
    var menuAberto = false;

    var abrirMenu = function () {
      focoAnterior = document.activeElement;
      menuAberto = true;
      menu.hidden = false;
      document.body.classList.add('menu-aberto');
      toggle.setAttribute('aria-expanded', 'true');
      if (closeBtn) {
        closeBtn.focus({ preventScroll: true });
      }
    };

    var fecharMenu = function (devolverFoco) {
      if (!menuAberto) {
        return;
      }
      menuAberto = false;
      menu.hidden = true;
      document.body.classList.remove('menu-aberto');
      toggle.setAttribute('aria-expanded', 'false');
      if (devolverFoco !== false) {
        var destino = focoAnterior && document.contains(focoAnterior) ? focoAnterior : toggle;
        destino.focus({ preventScroll: true });
      }
    };

    toggle.addEventListener('click', function () {
      if (menuAberto) {
        fecharMenu();
      } else {
        abrirMenu();
      }
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        fecharMenu();
      });
    }

    menu.querySelectorAll('a[href]').forEach(function (link) {
      link.addEventListener('click', function () {
        fecharMenu(false);
      });
    });

    document.addEventListener('keydown', function (evento) {
      if (!menuAberto) {
        return;
      }

      if (evento.key === 'Escape') {
        evento.preventDefault();
        fecharMenu();
        return;
      }

      if (evento.key === 'Tab') {
        var focaveis = Array.prototype.filter.call(
          menu.querySelectorAll('a[href], button:not([disabled])'),
          function (el) {
            return el.offsetParent !== null;
          }
        );

        if (!focaveis.length) {
          return;
        }

        var primeiro = focaveis[0];
        var ultimo = focaveis[focaveis.length - 1];

        if (!menu.contains(document.activeElement)) {
          evento.preventDefault();
          primeiro.focus();
        } else if (evento.shiftKey && document.activeElement === primeiro) {
          evento.preventDefault();
          ultimo.focus();
        } else if (!evento.shiftKey && document.activeElement === ultimo) {
          evento.preventDefault();
          primeiro.focus();
        }
      }
    });

    var desktop = window.matchMedia('(min-width: 1001px)');
    var aoMudarTela = function (evento) {
      if (evento.matches) {
        fecharMenu(false);
      }
    };

    if (typeof desktop.addEventListener === 'function') {
      desktop.addEventListener('change', aoMudarTela);
    } else if (typeof desktop.addListener === 'function') {
      desktop.addListener(aoMudarTela);
    }
  }

  /* ---------- Destaque do dia atual no horário ---------- */
  var diaHoje = new Date().getDay();

  document.querySelectorAll('.hours-row').forEach(function (linha) {
    var dias = (linha.getAttribute('data-days') || '').split(',');
    if (dias.indexOf(String(diaHoje)) !== -1) {
      linha.classList.add('is-today');
      var selo = linha.querySelector('.hours-today');
      if (selo) {
        selo.hidden = false;
      }
    }
  });

  /* ---------- Ano no rodapé ---------- */
  var ano = document.getElementById('ano');
  if (ano) {
    ano.textContent = String(new Date().getFullYear());
  }
})();
