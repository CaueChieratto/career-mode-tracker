import { Component, ErrorInfo, ReactNode } from "react";
import { reportObservabilityError } from "../../common/services/GlobalErrorHandler";
import Styles from "./ErrorBoundary.module.css";

interface ErrorBoundaryProps {
  children: ReactNode;
  areaName?: string;
  fallback?: ReactNode;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * ErrorBoundary global ou isolado para evitar tela branca e não expor detalhes internos.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const area = this.props.areaName ? `[${this.props.areaName}] ` : "";
    const errorName = error?.name || "Error";
    console.error(`${area}Erro inesperado na interface:`, {
      name: errorName,
      componentStack: info?.componentStack ? "[presente]" : "[ausente]",
    });
    reportObservabilityError({
      source: "react.error_boundary",
      errorName,
      area: this.props.areaName,
    });
  }

  private handleReset = (): void => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.props.fallback) {
      return this.props.fallback;
    }

    return (
      <div className={Styles.container} role="alert">
        <div className={Styles.card}>
          <h2 className={Styles.title}>Algo deu errado</h2>
          <p className={Styles.description}>
            Ocorreu uma falha inesperada ao exibir esta tela. Seus dados salvos
            não foram alterados.
          </p>
          <div className={Styles.actions}>
            <button
              type="button"
              className={Styles.primaryButton}
              onClick={this.handleReload}
            >
              Recarregar página
            </button>
            <button
              type="button"
              className={Styles.secondaryButton}
              onClick={this.handleReset}
            >
              Tentar novamente
            </button>
          </div>
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
