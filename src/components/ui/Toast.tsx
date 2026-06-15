import { Toaster, toast } from 'sonner';
import {
  CheckCircle,
  Warning,
  XCircle,
  Info,
  type IconProps
} from '@phosphor-icons/react';
import { cn } from './Panel';

/**
 * Custom Toast Provider configuring Sonner.
 */
export const ToastProvider = () => {
  return (
    <Toaster
      position="bottom-right"
      theme="dark"
      toastOptions={{
        className: "!bg-bg-elevated !border-border !text-text-primary !rounded-btn !shadow-none !p-3",
        closeButton: true,
        duration: 4000,
        classNames: {
          toast: 'synthia-toast',
          closeButton: 'synthia-toast-close'
        }
      }}
    />
  );
};

interface ToastContentProps {
  message: string;
  Icon: React.ForwardRefExoticComponent<IconProps & React.RefAttributes<SVGSVGElement>>;
  accentColor: string;
}

const ToastContent: React.FC<ToastContentProps> = ({ message, Icon, accentColor }) => (
  <div className="flex items-center gap-3 w-full">
    <div className={cn("w-1 h-6 rounded-full", accentColor)} />
    <Icon size={18} className={accentColor.replace('bg-', 'text-')} weight="regular" />
    <span className="text-sm font-sans">{message}</span>
  </div>
);

/**
 * Typed toast helper for Synthia.
 */
export const synthiaToast = {
  success: (msg: string) => toast.custom(() => (
    <div className="bg-bg-elevated border border-border p-3 rounded-btn w-[320px] shadow-lg">
      <ToastContent message={msg} Icon={CheckCircle} accentColor="bg-accent-green" />
    </div>
  )),
  warning: (msg: string) => toast.custom(() => (
    <div className="bg-bg-elevated border border-border p-3 rounded-btn w-[320px] shadow-lg">
      <ToastContent message={msg} Icon={Warning} accentColor="bg-accent-amber" />
    </div>
  )),
  error: (msg: string) => toast.custom(() => (
    <div className="bg-bg-elevated border border-border p-3 rounded-btn w-[320px] shadow-lg">
      <ToastContent message={msg} Icon={XCircle} accentColor="bg-accent-red" />
    </div>
  )),
  info: (msg: string) => toast.custom(() => (
    <div className="bg-bg-elevated border border-border p-3 rounded-btn w-[320px] shadow-lg">
      <ToastContent message={msg} Icon={Info} accentColor="bg-accent-blue" />
    </div>
  )),
};
