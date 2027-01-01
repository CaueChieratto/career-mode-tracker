import { useEffect, useState } from "react";
import { AuthService } from "../../common/services/Auth/AuthService";
import { useOptionalAuth } from "../../common/contexts/AuthContext";
import Button from "../../components/Button";
import ContainerButton from "../../components/ContainerButton";
import ContainerIcon from "../../components/ContainerIcon";
import Input from "../../components/Input";
import Label from "../../components/Label";
import Styles from "./Login.module.css";
import { GoLock } from "react-icons/go";
import { MdOutlineEmail } from "react-icons/md";
import { FiEye, FiEyeOff } from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import { toast } from "../../common/services/ToastService";
import { validateEmail, validatePassword } from "../../common/validators";

const Login = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "login" | "register" | null
  >(null);
  const isSubmitting = pendingAction !== null;
  const navigate = useNavigate();
  const authState = useOptionalAuth();
  const currentUser = authState?.user ?? null;
  const authLoading = authState?.authLoading ?? false;

  useEffect(() => {
    if (!authLoading && currentUser) {
      navigate("/CareersPage", { replace: true });
    }
  }, [authLoading, currentUser, navigate]);

  function linkCareersPage() {
    navigate("/CareersPage");
  }

  const handleAuthError = (err: unknown) => {
    let message = "Ocorreu um erro. Por favor, tente novamente.";
    const firebaseCode =
      typeof err === "object" &&
      err !== null &&
      "code" in err &&
      typeof (err as { code?: unknown }).code === "string"
        ? (err as { code: string }).code
        : null;
    if (firebaseCode) {
      switch (firebaseCode) {
        case "auth/invalid-email":
          message = "O e-mail fornecido não é válido.";
          break;
        case "auth/user-not-found":
        case "auth/wrong-password":
        case "auth/invalid-credential":
          message = "E-mail ou senha incorretos.";
          break;
        case "auth/email-already-in-use":
          message = "Este e-mail já está em uso.";
          break;
        case "auth/weak-password":
          message = "A senha precisa ter pelo menos 6 caracteres.";
          break;
        case "auth/too-many-requests":
          message =
            "Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.";
          break;
        case "auth/user-disabled":
          message = "Esta conta está desativada.";
          break;
        case "auth/network-request-failed":
          message =
            "Falha de conexão. Verifique sua internet e tente novamente.";
          break;
        default:
          message = "Erro de autenticação. Verifique suas credenciais.";
      }
    }
    toast.error(message);
  };

  const handleLogin = async () => {
    if (isSubmitting) return;
    const emailRes = validateEmail(email, { required: true });
    if (!emailRes.valid) {
      toast.warning(emailRes.error!);
      return;
    }
    const passwordRes = validatePassword(password, {
      required: true,
      minLength: 1,
    });
    if (!passwordRes.valid) {
      toast.warning(passwordRes.error!);
      return;
    }
    setPendingAction("login");
    try {
      await AuthService.login(email, password);
      toast.success("Login realizado com sucesso!");
      linkCareersPage();
    } catch (err) {
      handleAuthError(err);
    } finally {
      setPendingAction(null);
    }
  };

  const handleRegister = async () => {
    if (isSubmitting) return;
    const emailRes = validateEmail(email, { required: true });
    if (!emailRes.valid) {
      toast.warning(emailRes.error!);
      return;
    }
    const passwordRes = validatePassword(password, {
      required: true,
      minLength: 6,
    });
    if (!passwordRes.valid) {
      toast.warning(passwordRes.error!);
      return;
    }
    setPendingAction("register");
    try {
      await AuthService.register(email, password);
      toast.success("Conta criada com sucesso!");
      linkCareersPage();
    } catch (err) {
      handleAuthError(err);
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <div className={Styles.login}>
      <h1 className={Styles.h1}>Faça seu Login</h1>
      <Label htmlFor="email">
        <ContainerIcon color="black" className={Styles.icon}>
          <MdOutlineEmail size={18} />
        </ContainerIcon>
        <Input
          className={Styles.input}
          placeholder="Email"
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Label>
      <Label htmlFor="password">
        <ContainerIcon color="black" className={Styles.icon}>
          <GoLock size={18} />
        </ContainerIcon>
        <Input
          className={`${Styles.input} ${Styles.passwordInput}`}
          placeholder="Senha"
          id="password"
          name="password"
          type={showPassword ? "text" : "password"}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          type="button"
          className={Styles.togglePasswordButton}
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
          aria-pressed={showPassword}
        >
          {showPassword ? (
            <FiEyeOff size={18} aria-hidden="true" />
          ) : (
            <FiEye size={18} aria-hidden="true" />
          )}
        </button>
      </Label>
      <ContainerButton className={Styles.containerButtons}>
        <Button onClick={handleLogin} typeButton="primary" disabled={isSubmitting}>
          {pendingAction === "login" ? "Entrando..." : "Entrar"}
        </Button>
        <Button
          onClick={handleRegister}
          typeButton="secondary"
          disabled={isSubmitting}
        >
          {pendingAction === "register" ? "Criando..." : "Criar Conta"}
        </Button>
      </ContainerButton>
    </div>
  );
};

export default Login;
