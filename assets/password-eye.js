/* Adds a show/hide eye button to every password box on pages that do not use auth-ui.js */
(function () {
    "use strict";

    const style = document.createElement("style");
    style.textContent = `
        .pw-wrap { position: relative; }
        .pw-wrap input { width: 100%; padding-right: 48px; box-sizing: border-box; }
        .pw-wrap input::-ms-reveal { display: none; }
        .pw-eye { position: absolute; top: 50%; right: 4px; width: 38px; height: 38px;
            display: flex; align-items: center; justify-content: center; padding: 0; margin: 0;
            border: 0; border-radius: 8px; background: transparent; color: #64748b;
            cursor: pointer; transform: translateY(-50%); }
        .pw-eye:hover { color: #192641; }
        .pw-eye:focus-visible { outline: 2px solid #b88b36; outline-offset: -2px; }
        .pw-eye .slash { display: none; }
        .pw-eye.is-visible .slash { display: inline; }
    `;
    document.head.append(style);

    document.querySelectorAll('input[type="password"]').forEach(function (input) {
        const wrap = document.createElement("div");
        wrap.className = "pw-wrap";
        input.replaceWith(wrap);

        const button = document.createElement("button");
        button.type = "button";
        button.className = "pw-eye";
        button.innerHTML = `
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
                 stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/>
                <circle cx="12" cy="12" r="3"/>
                <path class="slash" d="M4 4l16 16"/>
            </svg>`;

        function show(visible) {
            input.type = visible ? "text" : "password";
            button.classList.toggle("is-visible", visible);
            button.title = visible ? "Hide password" : "Show password";
            button.setAttribute("aria-label", button.title);
        }

        button.addEventListener("click", () => show(input.type === "password"));
        show(false);
        wrap.append(input, button);
    });
})();
