package com.eunaman.pcm;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.ImageView;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.content.res.Configuration;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;

/**
 * EunamanActivity — Motor Ultra-Robusto de Alta Disponibilidade.
 * CONFIGURADO PARA OPERAÇÃO 100% OFFLINE E SINCRONIZAÇÃO AUTOMÁTICA.
 */
public class EunamanActivity extends AppCompatActivity {

    private static final String TAG = "EunamanPCM";
    private static final int REQUEST_CAMERA        = 1001;
    // 1600px / 80%: nítido o bastante pra ler placa/documento, e leve o bastante pra viajar
    // dentro do próprio registro (base64) na sincronização offline. Compressão única — o JS
    // não recomprime mais (antes reduzia de novo pra 900px/65%, por isso a foto saía ruim).
    private static final int MAX_IMAGE_SIZE_PX     = 1600;
    private static final int JPEG_QUALITY          = 80;
    private static final long PAGE_LOAD_TIMEOUT_MS = 12000;

    private WebView     webView;
    private ProgressBar progressBar;
    private ImageView   splashScreen;

    // Trava de seguranca para navegacao pendurada: ao retomar do segundo plano no Android,
    // a ConnectivityManager pode reportar rede disponivel antes do radio realmente terminar
    // de reconectar, deixando a requisicao da pagina pendurada sem nunca chamar
    // onReceivedError nem onPageFinished (nao eh um erro, so nunca responde). Sem isso a
    // splash/"Carregando Sistema" fica presa pra sempre, porque nem a splash eh liberada
    // nem o JS da pagina chega a carregar pra acionar o proprio timer de seguranca dele.
    private final Handler watchdogHandler = new Handler(Looper.getMainLooper());
    private Runnable pageLoadWatchdogRunnable;

    private boolean isLoggingOut = false;
    // true quando o WebView está no site ao vivo (módulos de escritório) em vez do app
    // de campo embutido — usado só pela navegação de voltar (handleBackNavigation).
    private boolean estaNoSiteAoVivo = false;

    // Safe-area real do aparelho (status bar / barra de gestos / cutout), em dp — convertida
    // de WindowInsetsCompat (pixels fisicos) e injetada como CSS custom properties no
    // documento (document.documentElement.style), porque o Android WebView (Chromium) so
    // preenche env(safe-area-inset-*) a partir de DISPLAY CUTOUT, nao a partir da altura
    // generica da status/navigation bar como o Safari faz no iOS — sem essa injecao nativa,
    // env(safe-area-inset-top) fica 0 em aparelhos sem notch/cutout mesmo em edge-to-edge,
    // e a AppBar do field-app (que depende de --safe-top) fica atras da status bar.
    private float safeAreaTopDp = 0f;
    private float safeAreaRightDp = 0f;
    private float safeAreaBottomDp = 0f;
    private float safeAreaLeftDp = 0f;
    // Altura real do teclado (dp) -- exposta pro JS (window.__eunamanKeyboardHeight) porque
    // document.documentElement.clientHeight/window.innerHeight/visualViewport.height NÃO
    // encolhem quando o teclado abre nesta arquitetura (confirmado em log real de device:
    // os três ficam constantes com o teclado aberto ou fechado) -- só o padding nativo da
    // WebView muda. Sem esse valor exposto, nenhum componente web consegue calcular "esse
    // elemento está escondido atrás do teclado?" corretamente, porque todas as APIs de
    // viewport do próprio Chromium mentem nesse cenário.
    private float keyboardHeightDp = 0f;
    private static final int REQUEST_FILE_CHOOSER = 1004;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        setContentView(R.layout.activity_main);

        // Edge-to-edge (Fase 3 do plano de redesenho nativo): com targetSdk 36 (Android 15+)
        // isso ja eh forcado pelo sistema, mas setamos explicito aqui pra ter o MESMO
        // comportamento em todas as versoes suportadas (minSdk 21) — sem isso, em versoes
        // antigas o WebView fica recuado pelas barras de sistema em vez de desenhar atras
        // delas, o que quebraria o calculo de env(safe-area-inset-*) que o CSS do field-app
        // depende pra nao esconder conteudo. As barras ficam transparentes pra o conteudo
        // aparecer atras delas de verdade; o padding real vem do safe-area no CSS.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        // Navegacao de voltar via OnBackPressedDispatcher (API moderna do AndroidX, funciona
        // com o gesto preditivo de voltar do Android 13+/targetSdk 36 em TODOS os fabricantes).
        // Substitui o override antigo de onBackPressed(): com gesto de borda (sem botao fisico
        // nem software visivel — "tela infinita"), alguns aparelhos so entregam o gesto de
        // voltar atraves deste dispatcher quando o app declara enableOnBackInvokedCallback no
        // Manifest (ja adicionado) e registra o callback aqui, em vez de depender so do
        // override legado de Activity#onBackPressed().
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                handleBackNavigation();
            }
        });

        webView      = findViewById(R.id.webview);
        progressBar  = findViewById(R.id.loading_progress);
        splashScreen = findViewById(R.id.splash_screen);

        if (webView != null) {
            configureWebView();
            if (savedInstanceState != null) {
                android.webkit.WebBackForwardList historico = webView.restoreState(savedInstanceState);
                if (historico == null) {
                    // Restauracao falhou (Bundle invalido/incompativel) — o WebView fica sem
                    // nenhuma pagina carregada. Sem isso, a splash nativa ficaria presa pra
                    // sempre porque nenhuma navegacao chega a acontecer.
                    Log.w(TAG, "restoreState() falhou, carregando URL inicial do zero.");
                    webView.loadUrl(getString(R.string.field_app_url));
                } else {
                    // restoreState() eh o caminho de "reabrir o app depois do Android matar o
                    // processo em segundo plano por falta de memoria" — o caso mais comum de
                    // todos, e tipicamente numa tela profunda (ex: /mao-de-obra), nao na Home.
                    // Ele NAO dispara onPageStarted/onPageFinished de forma confiavel em todas
                    // as versoes do WebView, entao o watchdog normal (armado dentro de
                    // onPageStarted) pode nunca ser ativado nesse caminho especifico. Arma aqui
                    // tambem, direto, sem depender de nenhum callback do WebViewClient.
                    armWatchdogAposRestoreState();
                }
            } else {
                // Se o app foi aberto por um link externo (ex: e-mail de redefinição de senha,
                // que usa App Links para abrir direto no app), carrega essa URL específica.
                // Caso contrário (abertura normal pelo ícone), carrega o app de campo embutido
                // por padrão (Fase 3 do redesenho nativo) — o site ao vivo (launch_url) agora
                // só é alcançado explicitamente via EunamanApp.openLiveSite() ("Módulos de
                // Escritório" no Menu).
                String deepLinkUrl = extractDeepLinkUrl(getIntent());
                webView.loadUrl(deepLinkUrl != null ? deepLinkUrl : getString(R.string.field_app_url));
            }
        }
    }

    /** Injeta a safe-area nativa (dp) como CSS custom properties no documento carregado. */
    private void aplicarSafeAreaNoWebView() {
        if (webView == null) return;
        String js = "(function(){var s=document.documentElement.style;"
                + "s.setProperty('--safe-top','" + safeAreaTopDp + "px');"
                + "s.setProperty('--safe-right','" + safeAreaRightDp + "px');"
                + "s.setProperty('--safe-bottom','" + safeAreaBottomDp + "px');"
                + "s.setProperty('--safe-left','" + safeAreaLeftDp + "px');"
                + "s.setProperty('--keyboard-height','" + keyboardHeightDp + "px');"
                + "window.__eunamanKeyboardHeight=" + keyboardHeightDp + ";"
                + "window.dispatchEvent(new CustomEvent('eunaman:keyboard-height-changed',{detail:" + keyboardHeightDp + "}));})();";
        webView.evaluateJavascript(js, null);
    }

    private void armWatchdogAposRestoreState() {
        watchdogHandler.removeCallbacks(pageLoadWatchdogRunnable);
        final String urlRestaurada = webView.getUrl();
        pageLoadWatchdogRunnable = () -> {
            Log.w(TAG, "Watchdog pos-restoreState: pagina nao confirmou carregamento em " + PAGE_LOAD_TIMEOUT_MS + "ms (" + urlRestaurada + "). Forcando reload.");
            webView.stopLoading();
            webView.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
            webView.loadUrl(urlRestaurada != null ? urlRestaurada : getString(R.string.launch_url));
        };
        watchdogHandler.postDelayed(pageLoadWatchdogRunnable, PAGE_LOAD_TIMEOUT_MS);
    }

    @Override
    protected void onDestroy() {
        watchdogHandler.removeCallbacks(pageLoadWatchdogRunnable);
        if (networkCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(networkCallback);
            } catch (Exception ignored) {}
            networkCallback = null;
        }
        super.onDestroy();
    }

    /**
     * Logica compartilhada de "voltar" — invocada pelo OnBackPressedCallback registrado em
     * onCreate() (gesto de borda / predictive back / botao fisico, todos passam por aqui).
     */
    private void handleBackNavigation() {
        // No site ao vivo (módulos de escritório, aberto via EunamanApp.openLiveSite()),
        // a navegação de voltar segue o histórico normal do WebView primeiro; só quando não
        // há mais pra onde voltar é que volta pro app de campo embutido.
        if (estaNoSiteAoVivo) {
            if (webView != null && webView.canGoBack()) {
                webView.goBack();
            } else {
                estaNoSiteAoVivo = false;
                webView.loadUrl(getString(R.string.field_app_url));
            }
            return;
        }
        // Voltar por etapa: primeiro pergunta ao app de campo se há uma janela/sub-tela aberta
        // (field-app/src/lib/backStack.ts). Se houver, ele fecha só ela e o voltar para aqui.
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){try{return !!(window.__eunamanVoltar&&window.__eunamanVoltar());}catch(e){return false;}})()",
                valor -> {
                    if (!"true".equals(valor)) voltarNoHistoricoOuMinimizar();
                });
            return;
        }
        voltarNoHistoricoOuMinimizar();
    }

    private void voltarNoHistoricoOuMinimizar() {
        // App de campo embutido (Fase 3 do redesenho nativo): o HashRouter (React Router)
        // grava historico de navegacao real dentro do proprio WebView, entao
        // webView.canGoBack()/goBack() ja navegam pela pilha de rotas da SPA exatamente
        // como no modo site-ao-vivo acima. So minimiza o app quando ja esta na raiz da
        // pilha (ex: tela de Menu, sem nenhuma rota anterior no historico).
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        // Raiz da pilha: minimiza (como o botao Home) em vez de finish(), preservando a
        // sessao/estado do WebView em memoria — reabrir pelo icone volta exatamente de onde
        // parou, sem recarregar a splash nem reautenticar.
        moveTaskToBack(false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);

        // Como a activity usa launchMode="singleTask", se o app já estiver aberto (em segundo
        // plano) e o usuário tocar em um link (ex: e-mail de redefinição de senha), o Android
        // entrega esse link aqui em vez de recriar a activity via onCreate(). Sem este método,
        // o link era descartado silenciosamente e o app apenas voltava para o primeiro plano
        // na tela em que já estava.
        String deepLinkUrl = extractDeepLinkUrl(intent);
        if (deepLinkUrl != null && webView != null) {
            webView.loadUrl(deepLinkUrl);
        }
    }


    /** Extrai a URL de um Intent de deep link (ACTION_VIEW), ou null se não for um. */
    private String extractDeepLinkUrl(Intent intent) {
        if (intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) {
            return null;
        }
        Uri data = intent.getData();
        return data != null ? data.toString() : null;
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) webView.saveState(outState);
    }

    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        
        // ── CONFIGURAÇÕES PARA OFFLINE TOTAL (100% FUNCIONAL) ──
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true); 
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        
        // ── PERSISTÊNCIA DE DADOS ──
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        
        // Caminho para armazenamento de banco de dados e LocalStorage
        String databasePath = this.getApplicationContext().getDir("databases", android.content.Context.MODE_PRIVATE).getPath();
        settings.setDatabasePath(databasePath);
        
        // ── ADAPTAÇÃO PARA TABLETS E TELAS GRANDES ──
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(false); // Mantém limpo, usa zoom do site
        
        // Estratégia de Cache Mestra: Prefere cache, busca rede em segundo plano
        settings.setCacheMode(WebSettings.LOAD_CACHE_ELSE_NETWORK);
        
        // Detecta o User Agent padrão e adiciona identificador do app
        String defaultUA = settings.getUserAgentString();
        settings.setUserAgentString(defaultUA + " EunamanApp/1.1 (Android; Tablet/Mobile)");

        CookieManager.getInstance().setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        }
        
        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);

        // Despacha a safe-area real (status bar / barra de gestos / cutout) pro CSS do
        // field-app — ver comentario dos campos safeArea*Dp acima sobre por que env(
        // safe-area-inset-*) sozinho nao basta no Android WebView.
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            float density = getResources().getDisplayMetrics().density;
            safeAreaTopDp = bars.top / density;
            safeAreaRightDp = bars.right / density;
            safeAreaBottomDp = bars.bottom / density;
            safeAreaLeftDp = bars.left / density;

            // android:windowSoftInputMode="adjustResize" para de funcionar sozinho quando a
            // janela e edge-to-edge (WindowCompat.setDecorFitsSystemWindows(false) acima) --
            // o Android nao encolhe mais a WebView quando o teclado abre, entao o Chromium
            // nunca faz scroll do campo focado pra cima do teclado, e o teclado cobre o que
            // o usuario esta digitando. Reproduzimos o adjustResize na mao aplicando o inset
            // do IME como padding nativo da WebView: encolhe a area DESENHADA quando o
            // teclado aparece. IMPORTANTE (confirmado com log real no device): isso NAO faz
            // document.documentElement.clientHeight/innerHeight/visualViewport.height
            // encolherem -- os tres continuam reportando a altura total, sem teclado, mesmo
            // com o padding nativo aplicado. Ou seja, nenhuma logica JS baseada em "isso
            // esta dentro do viewport?" (scrollIntoView, media queries, etc.) sabe que o
            // teclado existe. Por isso expomos keyboardHeightDp pro JS (abaixo) em vez de
            // confiar em qualquer API de viewport do proprio Chromium.
            int imeBottom = windowInsets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            keyboardHeightDp = imeBottom / density;
            v.setPadding(0, 0, 0, imeBottom);
            aplicarSafeAreaNoWebView();
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(webView);

        // A página roda num processo separado (renderer). Com a câmera embutida em primeiro
        // plano (CameraX + fotos em memória), o Android podia encerrar esse processo para
        // liberar memória por o app estar "invisível" — e, sem tratamento, isso derrubava o app
        // inteiro: ao voltar da câmera ele reiniciava e o formulário recarregava. Mantém o
        // renderer com prioridade alta mesmo enquanto a câmera está na frente.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            webView.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        }

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                // Se mesmo assim o processo da página cair, NÃO derruba o app (padrão do Android
                // quando não tratado): recria só a WebView e recarrega o app de campo — a rota e
                // o rascunho do formulário voltam do armazenamento local, e as fotos já
                // processadas continuam aguardando em arquivo (getPendingPhoto).
                Log.e(TAG, "Processo da página encerrado (crash=" + (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail.didCrash()) + "). Recriando a WebView.");
                recriarWebView();
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                if (progressBar != null) progressBar.setVisibility(View.VISIBLE);

                // Sempre usa o modo padrão: o Service Worker cuidará da inteligência offline.
                // Forçar LOAD_CACHE_ONLY aqui estava impedindo o carregamento de arquivos novos.
                view.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);

                // Watchdog: se a navegacao nao terminar em PAGE_LOAD_TIMEOUT_MS, forca reload
                // em modo cache-only. Independente da decisao acima (nao forcar cache-only de
                // saida), isso so age como ultimo recurso se a requisicao ficar pendurada sem
                // nunca chamar onReceivedError nem onPageFinished.
                watchdogHandler.removeCallbacks(pageLoadWatchdogRunnable);
                pageLoadWatchdogRunnable = () -> {
                    Log.w(TAG, "Watchdog: navegacao nao terminou em " + PAGE_LOAD_TIMEOUT_MS + "ms (" + url + "). Forcando carga via cache.");
                    view.stopLoading();
                    view.getSettings().setCacheMode(WebSettings.LOAD_CACHE_ONLY);
                    view.loadUrl(url);
                };
                watchdogHandler.postDelayed(pageLoadWatchdogRunnable, PAGE_LOAD_TIMEOUT_MS);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                watchdogHandler.removeCallbacks(pageLoadWatchdogRunnable);

                // Toda navegacao/reload reseta o documento (perde o inline style injetado
                // anteriormente) — reaplica a safe-area ja conhecida assim que a pagina carrega,
                // sem esperar um novo evento de WindowInsets (que so dispara de novo em
                // rotacao/mudanca real de inset).
                aplicarSafeAreaNoWebView();

                // Sincronização agressiva de cookies (Grava a sessão no disco físico)
                new Thread(() -> CookieManager.getInstance().flush()).start();

                if (splashScreen != null && splashScreen.getVisibility() == View.VISIBLE) {
                    splashScreen.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                }
                if (progressBar != null) progressBar.setVisibility(View.GONE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    // Se falhar a rede no frame principal, mostra tela de erro com opção de limpar cache.
                    String errorHtml = "<html><body style='display:flex;flex-direction:column;justify-content:center;align-items:center;height:100vh;font-family:sans-serif;text-align:center;padding:20px;'>"
                            + "<h2 style='color:#333;'>Erro de Carregamento</h2>"
                            + "<p style='color:#666;'>O sistema não conseguiu carregar os arquivos necessários.</p>"
                            + "<div style='display:flex;gap:10px;flex-direction:column;width:100%;max-width:300px;'>"
                            + "<button onclick='window.location.reload()' style='padding:15px;background:#22c55e;color:white;border:none;border-radius:12px;font-size:16px;font-weight:bold;'>Tentar Novamente</button>"
                            + "<button onclick='EunamanApp.clearCache()' style='padding:12px;background:#f4f4f5;color:#71717a;border:1px solid #e4e4e7;border-radius:12px;font-size:14px;'>Limpar Lixo e Reiniciar</button>"
                            + "</div>"
                            + "</body></html>";
                    view.loadDataWithBaseURL(null, errorHtml, "text/html", "UTF-8", null);
                    
                    if (splashScreen != null) splashScreen.setVisibility(View.GONE);
                    if (progressBar != null) progressBar.setVisibility(View.GONE);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar != null) {
                    progressBar.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
                    progressBar.setProgress(newProgress);
                }
                
                // Se chegar a 90% e ainda estiver splash, libera a visão para evitar travas
                if (newProgress > 90 && splashScreen != null && splashScreen.getVisibility() == View.VISIBLE) {
                    splashScreen.setVisibility(View.GONE);
                    webView.setVisibility(View.VISIBLE);
                }
            }

            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage consoleMessage) {
                Log.d(TAG, "JS_CONSOLE: " + consoleMessage.message() + " -- From line "
                        + consoleMessage.lineNumber() + " of "
                        + consoleMessage.sourceId());
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, WebChromeClient.FileChooserParams fileChooserParams) {
                EunamanActivity.this.filePathCallback = filePathCallback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("image/*");
                startActivityForResult(Intent.createChooser(i, "Selecionar Imagem"), REQUEST_FILE_CHOOSER);
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    request.grant(request.getResources());
                }
            }
        });

        webView.addJavascriptInterface(new EunamanJsBridge(), "EunamanApp");
        webView.addJavascriptInterface(new EunamanCameraBridge(), "EunamanCamera");
        setupNetworkMonitoring();
    }

    /** Troca a WebView cujo processo caiu por uma nova e recarrega o app de campo. */
    private void recriarWebView() {
        if (webView == null) return;
        android.view.ViewGroup pai = (android.view.ViewGroup) webView.getParent();
        android.view.ViewGroup.LayoutParams params = webView.getLayoutParams();
        int indice = pai != null ? pai.indexOfChild(webView) : -1;
        if (pai != null) pai.removeView(webView);
        try { webView.destroy(); } catch (Exception ignored) {}
        webView = new WebView(this);
        webView.setId(R.id.webview);
        if (pai != null) pai.addView(webView, indice, params);
        configureWebView();
        webView.loadUrl(getString(estaNoSiteAoVivo ? R.string.launch_url : R.string.field_app_url));
    }

    private boolean isNetworkAvailable() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            Network network = cm.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities capabilities = cm.getNetworkCapabilities(network);
            return capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
        }
        return cm.getActiveNetworkInfo() != null && cm.getActiveNetworkInfo().isConnected();
    }

    // Guardado pra ser desregistrado no onDestroy: sem isso cada recriação da Activity deixava
    // um callback vivo (segurando a Activity antiga na memória e disparando sync em dobro).
    private ConnectivityManager.NetworkCallback networkCallback;

    private void setupNetworkMonitoring() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && networkCallback == null) {
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    runOnUiThread(() -> {
                        if (webView != null) {
                            webView.getSettings().setCacheMode(WebSettings.LOAD_DEFAULT);
                            // Avisa o site para sincronizar apenas as atualizações offline
                            webView.loadUrl("javascript:(function(){ if(window.onNetworkSync) window.onNetworkSync(); })();");
                        }
                    });
                }
            };
            try {
                cm.registerDefaultNetworkCallback(networkCallback);
            } catch (Exception e) {
                networkCallback = null;
            }
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_FILE_CHOOSER && filePathCallback != null) {
            Uri[] results = (resultCode == Activity.RESULT_OK && data != null) ? new Uri[]{data.getData()} : null;
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        } else if (requestCode == REQUEST_CAMERA) {
            if (resultCode == Activity.RESULT_OK && data != null) {
                ArrayList<String> caminhos = data.getStringArrayListExtra(EunamanCameraActivity.EXTRA_RESULT_PATHS);
                boolean[] daCamera = data.getBooleanArrayExtra(EunamanCameraActivity.EXTRA_RESULT_FROM_CAMERA);
                if (caminhos != null && !caminhos.isEmpty()) {
                    final ArrayList<String> c = caminhos;
                    final boolean[] d = daCamera != null ? daCamera : new boolean[caminhos.size()];
                    new Thread(() -> processarFotos(c, d)).start();
                    return;
                }
            }
            apagarPastaCaptura();
            sendCameraResultError("Captura de foto cancelada ou falhou.");
        }
    }

    // Câmera embutida (EunamanCameraActivity, CameraX) — mesmo processo desta Activity, ver
    // nota em app/build.gradle. Antes abria o app de Câmera do sistema via
    // ACTION_IMAGE_CAPTURE; isso foi trocado porque o Android podia encerrar esta Activity em
    // segundo plano enquanto o app de Câmera (outro processo) estava em primeiro plano, pra
    // liberar memória em aparelhos com pouca RAM — ao voltar, a WebView recarregava do zero.
    // A permissão de câmera agora é pedida DENTRO da tela da câmera — assim, se negada, a
    // galeria continua disponível lá mesmo.
    private void abrirCameraEmbutida(int maxFotos) {
        abrirCameraEmbutida(maxFotos, false);
    }

    private void abrirCameraEmbutida(int maxFotos, boolean diretoNaGaleria) {
        try {
            File pasta = pastaCaptura();
            apagarPastaCaptura();
            //noinspection ResultOfMethodCallIgnored
            pasta.mkdirs();
            Intent intent = new Intent(this, EunamanCameraActivity.class);
            intent.putExtra(EunamanCameraActivity.EXTRA_OUTPUT_DIR, pasta.getAbsolutePath());
            intent.putExtra(EunamanCameraActivity.EXTRA_MAX_FOTOS, Math.max(1, Math.min(maxFotos, 20)));
            intent.putExtra(EunamanCameraActivity.EXTRA_ABRIR_GALERIA, diretoNaGaleria);
            startActivityForResult(intent, REQUEST_CAMERA);
        } catch (Exception e) {
            Log.e(TAG, "Erro ao iniciar a câmera embutida", e);
            sendCameraResultError("Não foi possível abrir a câmera: " + e.getMessage());
        }
    }

    private File pastaCaptura() {
        return new File(getExternalFilesDir(Environment.DIRECTORY_PICTURES), "captura_atual");
    }

    private void apagarPastaCaptura() {
        File[] arquivos = pastaCaptura().listFiles();
        if (arquivos != null) {
            for (File f : arquivos) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    // ── Fotos pendentes ──
    // O lote processado é gravado em arquivo e o JS BUSCA (getPendingPhoto), em vez de o Java
    // empurrar foto por foto: ao voltar da câmera a tela do app costuma ser desmontada e
    // montada de novo (re-sincronização ao voltar pro primeiro plano), e uma entrega que
    // caía nesse intervalo se perdia — ou chegava parte na tela antiga e parte na nova,
    // podendo duplicar. Agora: o lote só aparece pro JS quando está COMPLETO (grava num
    // arquivo temporário e renomeia no fim), a leitura já o consome (não dá pra aplicar duas
    // vezes), e o aviso "fotos prontas" é só um sinal — se a tela não estiver montada nessa
    // hora, ela busca o lote assim que montar. Em arquivo (não no Bundle) porque várias fotos
    // de ~300KB estourariam o limite de transação do Bundle (TransactionTooLargeException).

    private File arquivoPendentes() {
        return new File(getCacheDir(), "eunaman_fotos_pendentes.txt");
    }

    private File arquivoPendentesTemp() {
        return new File(getCacheDir(), "eunaman_fotos_pendentes.tmp");
    }

    private synchronized void limparPendentes() {
        //noinspection ResultOfMethodCallIgnored
        arquivoPendentes().delete();
        //noinspection ResultOfMethodCallIgnored
        arquivoPendentesTemp().delete();
    }

    /** Lê e CONSOME o lote completo (apaga o arquivo). Vazio se não houver lote pronto. */
    private synchronized String consumirPendentesJson() {
        File arq = arquivoPendentes();
        if (!arq.exists()) return "";
        ArrayList<String> lista = new ArrayList<>();
        try (java.io.BufferedReader r = new java.io.BufferedReader(new java.io.FileReader(arq))) {
            String linha;
            while ((linha = r.readLine()) != null) {
                if (!linha.isEmpty()) lista.add(linha);
            }
        } catch (IOException e) {
            Log.w(TAG, "Erro ao ler fotos pendentes", e);
            return "";
        } finally {
            //noinspection ResultOfMethodCallIgnored
            arq.delete();
        }
        if (lista.isEmpty()) return "";
        StringBuilder sb = new StringBuilder("{\"success\":true,\"dataUrls\":[");
        for (int i = 0; i < lista.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append('"').append(lista.get(i)).append('"');
        }
        return sb.append("]}").toString();
    }

    /** Processa todas (EXIF, 1600px, JPEG 80%), publica o lote completo e avisa o JS. */
    private void processarFotos(ArrayList<String> caminhos, boolean[] daCamera) {
        limparPendentes();
        int total = caminhos.size();
        int ok = 0;
        File temp = arquivoPendentesTemp();
        try (java.io.FileWriter w = new java.io.FileWriter(temp, false)) {
            for (int i = 0; i < total; i++) {
                boolean veioDaCamera = i < daCamera.length && daCamera[i];
                String dataUrl = processarUmaFoto(caminhos.get(i), veioDaCamera);
                if (dataUrl != null) {
                    w.write(dataUrl);
                    w.write("\n");
                    ok++;
                }
            }
        } catch (IOException e) {
            Log.e(TAG, "Erro ao gravar fotos processadas", e);
            ok = 0;
        } finally {
            apagarPastaCaptura();
        }

        if (ok == 0) {
            //noinspection ResultOfMethodCallIgnored
            temp.delete();
            sendCameraResultError("Não foi possível processar as fotos.");
            return;
        }
        synchronized (this) {
            //noinspection ResultOfMethodCallIgnored
            arquivoPendentes().delete();
            if (!temp.renameTo(arquivoPendentes())) {
                Log.e(TAG, "Erro ao publicar o lote de fotos");
                sendCameraResultError("Não foi possível processar as fotos.");
                return;
            }
        }
        if (ok < total) {
            final int falhas = total - ok;
            runOnUiThread(() -> Toast.makeText(this, falhas + " foto(s) não puderam ser processadas.", Toast.LENGTH_LONG).show());
        }
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript("if(window.onEunamanFotosProntas) window.onEunamanFotosProntas();", null);
            }
        });
    }

    private String processarUmaFoto(String caminho, boolean veioDaCamera) {
        File file = new File(caminho);
        if (!file.exists()) return null;
        Bitmap bitmap = null;
        try {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(caminho, options);

            int inSampleSize = 1;
            int srcWidth = options.outWidth;
            int srcHeight = options.outHeight;
            if (srcWidth > MAX_IMAGE_SIZE_PX || srcHeight > MAX_IMAGE_SIZE_PX) {
                int halfWidth = srcWidth / 2;
                int halfHeight = srcHeight / 2;
                while ((halfWidth / inSampleSize) >= MAX_IMAGE_SIZE_PX && (halfHeight / inSampleSize) >= MAX_IMAGE_SIZE_PX) {
                    inSampleSize *= 2;
                }
            }

            options.inJustDecodeBounds = false;
            options.inSampleSize = inSampleSize;
            bitmap = BitmapFactory.decodeFile(caminho, options);
            if (bitmap == null) return null;

            bitmap = rotateImageIfRequired(bitmap, caminho);

            // Cópia na galeria pública só pra foto tirada agora — a que veio da galeria já
            // está lá, salvar de novo duplicaria.
            if (veioDaCamera) saveImageToGallery(bitmap);

            bitmap = scaleBitmapIfRequired(bitmap);

            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            bitmap.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, baos);
            return "data:image/jpeg;base64," + Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            Log.e(TAG, "Erro ao processar imagem", e);
            return null;
        } finally {
            if (bitmap != null && !bitmap.isRecycled()) bitmap.recycle();
        }
    }

    private Bitmap rotateImageIfRequired(Bitmap img, String imagePath) throws IOException {
        ExifInterface ei = new ExifInterface(imagePath);
        int orientation = ei.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);

        switch (orientation) {
            case ExifInterface.ORIENTATION_ROTATE_90:
                return rotateImage(img, 90);
            case ExifInterface.ORIENTATION_ROTATE_180:
                return rotateImage(img, 180);
            case ExifInterface.ORIENTATION_ROTATE_270:
                return rotateImage(img, 270);
            default:
                return img;
        }
    }

    private static Bitmap rotateImage(Bitmap img, int degree) {
        Matrix matrix = new Matrix();
        matrix.postRotate(degree);
        Bitmap rotatedImg = Bitmap.createBitmap(img, 0, 0, img.getWidth(), img.getHeight(), matrix, true);
        if (rotatedImg != img) {
            img.recycle();
        }
        return rotatedImg;
    }

    private Bitmap scaleBitmapIfRequired(Bitmap img) {
        int width = img.getWidth();
        int height = img.getHeight();

        if (width <= MAX_IMAGE_SIZE_PX && height <= MAX_IMAGE_SIZE_PX) {
            return img;
        }

        int newWidth, newHeight;
        if (width > height) {
            newWidth = MAX_IMAGE_SIZE_PX;
            newHeight = (height * MAX_IMAGE_SIZE_PX) / width;
        } else {
            newHeight = MAX_IMAGE_SIZE_PX;
            newWidth = (width * MAX_IMAGE_SIZE_PX) / height;
        }

        Bitmap scaledImg = Bitmap.createScaledBitmap(img, newWidth, newHeight, true);
        if (scaledImg != img) {
            img.recycle();
        }
        return scaledImg;
    }

    private void sendCameraResultToWeb(final String jsonString) {
        runOnUiThread(() -> {
            if (webView != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
                    webView.evaluateJavascript("if(window.onEunamanCameraResult) { window.onEunamanCameraResult('" + jsonString.replace("\\", "\\\\").replace("'", "\\'") + "'); }", null);
                } else {
                    webView.loadUrl("javascript:if(window.onEunamanCameraResult) { window.onEunamanCameraResult('" + jsonString.replace("\\", "\\\\").replace("'", "\\'") + "'); }");
                }
            }
        });
    }

    private void sendCameraResultError(String errorMessage) {
        String jsonResponse = "{\"success\":false,\"error\":\"" + errorMessage.replace("\"", "\\\"") + "\"}";
        sendCameraResultToWeb(jsonResponse);
    }

    // Origem do site ao vivo (ex.: https://eunamansistema.vercel.app) — só ela é apagada no logout.
    private String origemSiteAoVivo() {
        Uri u = Uri.parse(getString(R.string.launch_url));
        return u.getScheme() + "://" + u.getHost();
    }

    private void performNativeLogout() {
        isLoggingOut = true;
        CookieManager.getInstance().removeAllCookies(success -> {
            // NUNCA WebStorage.deleteAllData(): apagava também o IndexedDB do app de campo
            // (file://) — fila de envio, fotos ainda não enviadas e rascunhos feitos offline.
            // Só a sessão do site ao vivo é apagada; o app de campo encerra a própria sessão
            // (supabase signOut local) ao abrir com ?sair=1, mantendo o que não sincronizou.
            WebStorage.getInstance().deleteOrigin(origemSiteAoVivo());
            runOnUiThread(() -> {
                webView.clearCache(true);
                // Logout sempre volta pro app de campo (home padrão, Fase 3) — nunca pro
                // site ao vivo, mesmo que o logout tenha sido disparado de lá.
                estaNoSiteAoVivo = false;
                webView.loadUrl(getString(R.string.field_app_url) + "?sair=1");
                isLoggingOut = false;
            });
        });
    }

    private void saveImageToGallery(Bitmap bitmap) {
        try {
            String timeStamp = new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.getDefault()).format(new Date());
            String imageFileName = "EUNAMAN_" + timeStamp + ".jpg";
            
            ContentValues values = new ContentValues();
            values.put(MediaStore.Images.Media.DISPLAY_NAME, imageFileName);
            values.put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/Eunaman");
                values.put(MediaStore.Images.Media.IS_PENDING, 1);
            }
            
            Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
            if (uri != null) {
                OutputStream out = getContentResolver().openOutputStream(uri);
                if (out != null) {
                    bitmap.compress(Bitmap.CompressFormat.JPEG, 95, out);
                    out.close();
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.clear();
                    values.put(MediaStore.Images.Media.IS_PENDING, 0);
                    getContentResolver().update(uri, values, null, null);
                }
                Log.d(TAG, "Foto salva com sucesso na galeria publica.");
            }
        } catch (Exception e) {
            Log.e(TAG, "Erro ao salvar imagem na galeria publica", e);
        }
    }

    private void openDownloadedFile(Uri uri, String mimeType) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mimeType);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "Erro ao abrir o arquivo", e);
            Toast.makeText(this, "Arquivo salvo. Instale um aplicativo para abrir arquivos do tipo " + mimeType, Toast.LENGTH_LONG).show();
        }
    }

    // ACTION_SEND + chooser (não ACTION_VIEW) — abre direto o menu de compartilhamento do
    // Android com o arquivo já anexado, pra cair com um toque no WhatsApp etc., em vez de
    // abrir um visualizador que exige um passo a mais pra achar o botão de compartilhar dele.
    private void shareDownloadedFile(Uri uri, String mimeType) {
        try {
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(Intent.createChooser(intent, "Compartilhar"));
        } catch (Exception e) {
            Log.e(TAG, "Erro ao compartilhar o arquivo", e);
            Toast.makeText(this, "Arquivo salvo na pasta Downloads. Abra o app de arquivos para compartilhar manualmente.", Toast.LENGTH_LONG).show();
        }
    }

    /** Modo escuro do sistema (Configurações do Android), independente do tema do app. */
    private boolean sistemaEmModoEscuro() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    // uiMode está em configChanges (a Activity não é recriada ao trocar claro/escuro no
    // sistema) — então avisamos o app de campo aqui pra ele trocar o tema na hora.
    @Override
    public void onConfigurationChanged(@NonNull Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (webView != null) {
            webView.evaluateJavascript("if(window.onEunamanSystemTheme){window.onEunamanSystemTheme(" + sistemaEmModoEscuro() + ");}", null);
        }
    }

    private class EunamanJsBridge {
        @JavascriptInterface
        public void logout() { runOnUiThread(EunamanActivity.this::performNativeLogout); }

        /** Tema do sistema, pro modo "Automático" do app de campo. */
        @JavascriptInterface
        public boolean isSystemDark() { return sistemaEmModoEscuro(); }

        /** Ícones da barra de status/navegação escuros (tema claro) ou claros (tema escuro). */
        @JavascriptInterface
        public void setSystemBarsLight(boolean claro) {
            runOnUiThread(() -> {
                WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                c.setAppearanceLightStatusBars(claro);
                c.setAppearanceLightNavigationBars(claro);
            });
        }

        // App de campo (embutido, file://) <-> site ao vivo (módulos de escritório) —
        // ver plano em C:\Users\pcmeu\.claude\plans\misty-bubbling-cookie.md. O app de
        // campo chama EunamanApp.openLiveSite() quando o usuário escolhe um módulo de
        // escritório; o site ao vivo (quando aberto assim) pode chamar openFieldApp()
        // pra voltar. estaNoSiteAoVivo rastreia o modo atual pro botão voltar do Android.
        @JavascriptInterface
        public void openLiveSite() {
            runOnUiThread(() -> {
                estaNoSiteAoVivo = true;
                webView.loadUrl(getString(R.string.launch_url));
            });
        }

        @JavascriptInterface
        public void openFieldApp() {
            runOnUiThread(() -> {
                estaNoSiteAoVivo = false;
                webView.loadUrl(getString(R.string.field_app_url));
            });
        }

        @JavascriptInterface
        public void clearCache() {
            runOnUiThread(() -> {
                // Só o cache HTTP (arquivos baixados). NÃO apaga armazenamento: antes rodava
                // WebStorage.deleteAllData(), que levava junto a fila offline e as fotos não
                // enviadas do app de campo e do site. Sessão (cookies) também fica.
                webView.clearCache(true);
                Toast.makeText(EunamanActivity.this, "Lixo de sistema removido. Reiniciando...", Toast.LENGTH_LONG).show();
                // Recarrega o mesmo modo em que o usuario estava (site ao vivo ou app de
                // campo embutido), em vez de sempre voltar pro site ao vivo.
                webView.loadUrl(estaNoSiteAoVivo ? getString(R.string.launch_url) : getString(R.string.field_app_url));
            });
        }

        @JavascriptInterface
        public void saveBase64File(String base64Data, String filename, String mimeType) {
            runOnUiThread(() -> {
                try {
                    String cleanBase64 = base64Data;
                    if (base64Data.contains(",")) {
                        cleanBase64 = base64Data.split(",")[1];
                    }
                    byte[] fileBytes = Base64.decode(cleanBase64, Base64.DEFAULT);

                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                    
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                        values.put(MediaStore.Downloads.IS_PENDING, 1);
                    }

                    String formatName = (mimeType != null && mimeType.contains("pdf")) ? "PDF" : 
                                      ((mimeType != null && (mimeType.contains("excel") || mimeType.contains("sheet"))) || filename.endsWith(".xlsx")) ? "Excel" : "Arquivo";

                    Uri uri = null;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (uri != null) {
                            OutputStream out = getContentResolver().openOutputStream(uri);
                            if (out != null) {
                                out.write(fileBytes);
                                out.close();
                            }
                            values.clear();
                            values.put(MediaStore.Downloads.IS_PENDING, 0);
                            getContentResolver().update(uri, values, null, null);
                            Toast.makeText(EunamanActivity.this, formatName + " salvo na pasta Downloads: " + filename, Toast.LENGTH_LONG).show();
                            openDownloadedFile(uri, mimeType);
                        } else {
                            Toast.makeText(EunamanActivity.this, "Erro ao salvar arquivo", Toast.LENGTH_SHORT).show();
                        }
                    } else {
                        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                        if (!downloadsDir.exists()) {
                            downloadsDir.mkdirs();
                        }
                        File file = new File(downloadsDir, filename);
                        java.io.FileOutputStream fos = new java.io.FileOutputStream(file);
                        fos.write(fileBytes);
                        fos.close();
                        
                        Intent mediaScanIntent = new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE);
                        mediaScanIntent.setData(Uri.fromFile(file));
                        sendBroadcast(mediaScanIntent);

                        Toast.makeText(EunamanActivity.this, formatName + " salvo na pasta Downloads: " + filename, Toast.LENGTH_LONG).show();
                        
                        try {
                            String authority = getPackageName() + ".provider";
                            Uri contentUri = FileProvider.getUriForFile(EunamanActivity.this, authority, file);
                            openDownloadedFile(contentUri, mimeType);
                        } catch (Exception e) {
                            Log.e(TAG, "Erro ao obter URI do FileProvider para abrir o arquivo", e);
                        }
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Erro ao salvar arquivo base64", e);
                    Toast.makeText(EunamanActivity.this, "Erro ao salvar arquivo: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }

        // Mesma lógica de salvamento de saveBase64File, mas termina abrindo direto o menu
        // nativo de compartilhamento do Android (ACTION_SEND + chooser) em vez de só
        // visualizar o arquivo — usado quando o botão é "Compartilhar", não "Baixar". Antes
        // disso, o lado JS tentava navigator.share() (Web Share API), que esse WebView não
        // suporta pra arquivos — sempre caía num alerta de "não suportado" mesmo já tendo
        // salvo o arquivo certinho.
        @JavascriptInterface
        public void shareBase64File(String base64Data, String filename, String mimeType) {
            runOnUiThread(() -> {
                try {
                    String cleanBase64 = base64Data;
                    if (base64Data.contains(",")) {
                        cleanBase64 = base64Data.split(",")[1];
                    }
                    byte[] fileBytes = Base64.decode(cleanBase64, Base64.DEFAULT);

                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    values.put(MediaStore.Downloads.MIME_TYPE, mimeType);

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                        values.put(MediaStore.Downloads.IS_PENDING, 1);
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (uri != null) {
                            OutputStream out = getContentResolver().openOutputStream(uri);
                            if (out != null) {
                                out.write(fileBytes);
                                out.close();
                            }
                            values.clear();
                            values.put(MediaStore.Downloads.IS_PENDING, 0);
                            getContentResolver().update(uri, values, null, null);
                            shareDownloadedFile(uri, mimeType);
                        } else {
                            Toast.makeText(EunamanActivity.this, "Erro ao salvar arquivo", Toast.LENGTH_SHORT).show();
                        }
                    } else {
                        File downloadsDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                        if (!downloadsDir.exists()) {
                            downloadsDir.mkdirs();
                        }
                        File file = new File(downloadsDir, filename);
                        java.io.FileOutputStream fos = new java.io.FileOutputStream(file);
                        fos.write(fileBytes);
                        fos.close();

                        Intent mediaScanIntent = new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE);
                        mediaScanIntent.setData(Uri.fromFile(file));
                        sendBroadcast(mediaScanIntent);

                        try {
                            String authority = getPackageName() + ".provider";
                            Uri contentUri = FileProvider.getUriForFile(EunamanActivity.this, authority, file);
                            shareDownloadedFile(contentUri, mimeType);
                        } catch (Exception e) {
                            Log.e(TAG, "Erro ao obter URI do FileProvider para compartilhar o arquivo", e);
                        }
                    }
                } catch (Exception e) {
                    Log.e(TAG, "Erro ao salvar arquivo base64 para compartilhar", e);
                    Toast.makeText(EunamanActivity.this, "Erro ao salvar arquivo: " + e.getMessage(), Toast.LENGTH_LONG).show();
                }
            });
        }
    }

    private class EunamanCameraBridge {
        /** Campo de foto única (horímetro, KM, foto da descrição...). */
        @JavascriptInterface
        public void openCamera() {
            runOnUiThread(() -> abrirCameraEmbutida(1));
        }

        /** Campo com várias fotos: permite capturar/escolher até `max` de uma vez. */
        @JavascriptInterface
        public void openCameraMulti(int max) {
            runOnUiThread(() -> abrirCameraEmbutida(max));
        }

        /**
         * "Escolher da galeria": abre o seletor de fotos do Android pela câmera embutida (mesmo
         * fluxo, processamento e entrega das fotos da câmera), em vez do seletor de arquivos do
         * WebView — aquele perdia a foto quando o Android recriava a tela no meio da escolha.
         */
        @JavascriptInterface
        public void openGallery(int max) {
            runOnUiThread(() -> abrirCameraEmbutida(Math.max(1, max), true));
        }

        /** Lote completo de fotos processadas; a leitura já o consome (nunca entrega duas vezes). */
        @JavascriptInterface
        public String getPendingPhoto() {
            return consumirPendentesJson();
        }

        /** O JS chama depois de aplicar as fotos — evita entregar o mesmo lote duas vezes. */
        @JavascriptInterface
        public void clearPendingPhotos() {
            limparPendentes();
        }
    }
}
