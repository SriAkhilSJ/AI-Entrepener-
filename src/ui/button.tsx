import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'outline' | 'danger';

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  children: ReactNode;
};

/**
 * The one button (frontend-components.md): `primary`, `outline`, `danger`,
 * `disabled`. 44px minimum, because the tap target matters more than density.
 */
export function Button({ variant = 'outline', children, className, ...rest }: ButtonProps): ReactNode {
  const classes = `btn btn--${variant}${className ? ` ${className}` : ''}`;
  return (
    <button type="button" className={classes} {...rest}>
      {children}
    </button>
  );
}
