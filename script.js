
// =====================================
// SORTER - CONTROL MANUAL
// =====================================

const PWM_MAX = 70;
const UPDATE_TIME = 500;
const REQUEST_TIMEOUT = 1500;

let connected = false;
let pendingCommands = 0;
let revision = 0;

let commandQueue = Promise.resolve();

const $ = id => document.getElementById(id);

// Detectar vista previa en Live Server

const localPreview =
    location.protocol === "file:" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "localhost";

// =====================================
// COMUNICACION CON EL ESP32
// =====================================

async function api(path, options = {}) {

    const controller = new AbortController();

    const timeout = setTimeout(() => {
        controller.abort();
    }, REQUEST_TIMEOUT);

    try {

        const response = await fetch(path, {
            ...options,
            cache: "no-store",
            signal: controller.signal
        });

        if (!response.ok) {
            throw new Error("Error HTTP");
        }

        return await response.json();

    } finally {

        clearTimeout(timeout);
    }
}

// =====================================
// ESTADO DE CONEXION
// =====================================

function setConnection(state) {

    connected = state;

    $("connection-status").textContent =
        state ? "ESP32 conectado" : "Desconectado";

    $("connection-dot").classList.toggle(
        "connected",
        state
    );

    if (!state) {

        for (const id of ["m1", "m2"]) {

            $(id + "-status").textContent =
                "Sin conexión";

            $(id + "-status").classList.remove(
                "running",
                "waiting"
            );

            $(id + "-direction").textContent =
                "Sin confirmar";

            $(id + "-message").textContent =
                "Estado del motor desconocido";

            $(id + "-left").classList.remove(
                "selected"
            );

            $(id + "-right").classList.remove(
                "selected"
            );
        }
    }

    updateControls();
}

// =====================================
// HABILITAR Y DESHABILITAR CONTROLES
// =====================================

function updateControls() {

    const enabled =
        connected && pendingCommands === 0;

    for (const id of ["m1", "m2"]) {

        $(id + "-left").disabled = !enabled;

        $(id + "-right").disabled = !enabled;

        $(id + "-resume").disabled = !enabled;

        $(id + "-speed").disabled = !enabled;

        // Mantener disponible el paro
        // mientras exista conexion.

        $(id + "-stop").disabled = !connected;
    }

    $("stop-all").disabled = !connected;
}

// =====================================
// CONTROL DE LOS DESLIZADORES
// =====================================

function updateSlider(id, value) {

    value = Math.max(
        0,
        Math.min(PWM_MAX, Number(value))
    );

    const slider = $(id + "-speed");

    slider.value = value;

    $(id + "-speed-value").textContent =
        value;

    const progress =
        (value / PWM_MAX) * 100;

    slider.style.setProperty(
        "--progress",
        progress + "%"
    );
}

// =====================================
// ENVIO DE COMANDOS
// =====================================

function sendCommand(path, data = {}) {

    const isStop =
        path === "/api/stop" ||
        data.action === "stop";

    // Evitar acumular ordenes de movimiento.
    // Las ordenes de paro siguen disponibles.

    if (!isStop &&
        (!connected || pendingCommands > 0)) {

        return Promise.resolve(false);
    }

    pendingCommands++;
    revision++;

    updateControls();

    const task = commandQueue.then(async () => {

        if (!connected && !isStop) {

            return false;
        }

        try {

            const result = await api(path, {

                method: "POST",

                headers: {
                    "Content-Type":
                        "application/x-www-form-urlencoded"
                },

                body: new URLSearchParams(data)
            });

            if (result.ok !== true) {

                throw new Error(
                    "Comando rechazado"
                );
            }

            return true;

        } catch (error) {

            console.error(error);

            setConnection(false);

            return false;
        }
    });

    commandQueue = task.finally(() => {

        pendingCommands--;

        revision++;

        updateControls();
    });

    return commandQueue;
}

// =====================================
// COMANDOS INDIVIDUALES DE MOTOR
// =====================================

function motorCommand(motor, action, value) {

    const data = {
        motor: motor,
        action: action
    };

    if (value !== undefined) {

        data.value = Math.max(
            0,
            Math.min(PWM_MAX, Number(value))
        );
    }

    const message = $("m" + motor + "-message");

    if (action === "stop") {

        message.textContent =
            "Solicitando paro...";

    } else if (action === "speed") {

        message.textContent =
            "Actualizando velocidad...";

    } else {

        message.textContent =
            "Enviando comando...";
    }

    return sendCommand("/api/motor", data);
}

// =====================================
// MOSTRAR ESTADO DE LOS MOTORES
// =====================================

function renderMotor(id, motor) {

    const status = $(id + "-status");

    const message = $(id + "-message");

    status.classList.remove(
        "running",
        "waiting"
    );

    // MOTOR ESPERANDO CAMBIO DE GIRO

    if (motor.state === "waiting") {

        status.textContent = "Esperando";

        status.classList.add("waiting");

        message.textContent =
            "Pausa de seguridad: cambio de giro";

    }

    // MOTOR EN FUNCIONAMIENTO

    else if (motor.state === "running") {

        status.textContent = "En movimiento";

        status.classList.add("running");

        message.textContent =
            "Motor en funcionamiento";

    }

    // MOTOR DETENIDO

    else {

        status.textContent = "Detenido";

        message.textContent =
            "Motor detenido";
    }

    // SENTIDO DE GIRO

    const direction = motor.direction;

    $(id + "-direction").textContent =

        direction === "left"
            ? "Izquierda"

            : direction === "right"
                ? "Derecha"

                : "Sin confirmar";

    // RESALTAR BOTON DE DIRECCION

    $(id + "-left").classList.toggle(
        "selected",
        direction === "left"
    );

    $(id + "-right").classList.toggle(
        "selected",
        direction === "right"
    );

    // Evitar interferir mientras
    // el usuario mueve el deslizador.

    if (
        document.activeElement !==
        $(id + "-speed")
    ) {

        updateSlider(id, motor.speed);
    }
}

// =====================================
// CONSULTAR ESTADO DEL ESP32
// =====================================

async function updateSystem() {

    if (localPreview) {

        return;
    }

    const currentRevision = revision;

    try {

        if (pendingCommands === 0) {

            const data = await api("/api/status");

            // Ignorar respuestas antiguas.

            if (
                currentRevision === revision &&
                pendingCommands === 0
            ) {

                if (!data.m1 || !data.m2) {

                    throw new Error(
                        "Respuesta incorrecta"
                    );
                }

                renderMotor("m1", data.m1);

                renderMotor("m2", data.m2);

                setConnection(true);
            }
        }

    } catch (error) {

        if (currentRevision === revision) {

            setConnection(false);
        }

    } finally {

        setTimeout(
            updateSystem,
            UPDATE_TIME
        );
    }
}

// =====================================
// PARO GENERAL
// =====================================

function stopAll() {

    $("m1-message").textContent =
        "Solicitando paro general...";

    $("m2-message").textContent =
        "Solicitando paro general...";

    return sendCommand("/api/stop");
}

// =====================================
// CONFIGURAR BOTONES DE CADA MOTOR
// =====================================

function configureMotor(motor) {

    const id = "m" + motor;

    // GIRAR A LA IZQUIERDA

    $(id + "-left").addEventListener(
        "click",
        () => {

            motorCommand(motor, "left");
        }
    );

    // GIRAR A LA DERECHA

    $(id + "-right").addEventListener(
        "click",
        () => {

            motorCommand(motor, "right");
        }
    );

    // DETENER MOTOR

    $(id + "-stop").addEventListener(
        "click",
        () => {

            motorCommand(motor, "stop");
        }
    );

    // CONTINUAR MOVIMIENTO

    $(id + "-resume").addEventListener(
        "click",
        () => {

            motorCommand(motor, "resume");
        }
    );

    // DESLIZADOR DE VELOCIDAD

    const slider = $(id + "-speed");

    // Actualizacion visual del porcentaje

    slider.addEventListener(
        "input",
        event => {

            updateSlider(
                id,
                event.target.value
            );
        }
    );

    // Enviar velocidad al ESP32
    // al terminar de mover el deslizador.

    slider.addEventListener(
        "change",
        event => {

            motorCommand(
                motor,
                "speed",
                event.target.value
            );

            slider.blur();
        }
    );
}

// =====================================
// INICIO DE LA PAGINA
// =====================================

document.addEventListener(
    "DOMContentLoaded",
    () => {

        // Configurar ambos motores

        configureMotor(1);

        configureMotor(2);

        // Velocidades iniciales visuales

        updateSlider("m1", 50);

        updateSlider("m2", 50);

        // Boton de paro general

        $("stop-all").addEventListener(
            "click",
            stopAll
        );

        // Iniciar con controles bloqueados

        setConnection(false);

        // Comprobar si estamos en Live Server

        if (localPreview) {

            $("connection-status").textContent =
                "Vista previa local";

            $("m1-message").textContent =
                "Esperando conexión al ESP32";

            $("m2-message").textContent =
                "Esperando conexión al ESP32";

        } else {

            // Comenzar comunicacion real

            updateSystem();
        }
    }
);
