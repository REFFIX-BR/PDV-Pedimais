/**
 * Arquivo: src/components/AppSidebar/AppSidebar.tsx
 * Objetivo: renderiza menu lateral no padrão do legado com suporte a desktop colapsado e drawer mobile.
 * Entradas esperadas: recebe página ativa, usuário, estado responsivo e callbacks de navegação/logout.
 */
import {
  Building2,
  BadgeDollarSign,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FileText,
  History,
  House,
  Info,
  Landmark,
  Wallet,
  Menu,
  Package,
  PackageCheck,
  Receipt,
  Repeat2,
  Ticket,
  ShoppingCart,
  Store,
  Truck,
  UserCog,
  UsersRound,
  UserRoundPlus,
  ArrowDownToLine,
  ArrowUpFromLine,
  Settings2,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import BrandLogo from "@/components/BrandLogo";
import BrandWordmark from "@/components/BrandWordmark";
import AppVersionLabel from "@/components/Desktop/AppVersionLabel";
import UserMenu from "./UserMenu";
import LowStockBell from "@/components/Stock/LowStockBell";
import { canAccessPage } from "@/domain/access/pageAccess";

export type PageKey =
  | "home"
  | "cadastro-cliente"
  | "cadastro-fornecedor"
  | "cadastro-produto"
  | "historico-vendas"
  | "relatorios"
  | "vendas"
  | "fiscal"
  | "pagamentos"
  | "estoque"
  | "caixa"
  | "caixas-abertos"
  | "sangria"
  | "suprimento"
  | "compras"
  | "devolucoes"
  | "cupons"
  | "crm-fidelidade"
  | "omnichannel"
  | "conta-de-usuario"
  | "minha-empresa"
  | "configuracoes"
  | "sobre-pdv"
  | "editar-perfil";

type SidebarItemProps = {
  icon: ReactNode;
  label: string;
  active?: boolean;
  collapsed: boolean;
  nested?: boolean;
  onClick: () => void;
};

type NavChild = {
  key: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
};

type NavGroup = {
  id: string;
  label: string;
  icon: ReactNode;
  children: NavChild[];
};

function SidebarItem({
  icon,
  label,
  active,
  collapsed,
  nested = false,
  onClick,
}: SidebarItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`w-full flex items-center gap-3 rounded-xl transition border text-left focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_rgba(46,191,244,0.22)] ${
        nested ? "p-2.5 pl-3" : "p-3"
      } ${
        active
          ? "border-secondary/30 bg-accent/12 text-text-primary shadow-sm"
          : "border-transparent hover:border-border-secondary hover:bg-accent/10 hover:text-text-primary"
      }`}
    >
      <div className="text-accent">{icon}</div>
      {!collapsed && <span className="flex-1 whitespace-nowrap">{label}</span>}
      {!collapsed && !nested && <ChevronRight size={14} className="text-text-secondary" />}
    </button>
  );
}

type SidebarGroupProps = {
  label: string;
  icon: ReactNode;
  open: boolean;
  active: boolean;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
};

function SidebarGroup({
  label,
  icon,
  open,
  active,
  collapsed,
  onToggle,
  children,
}: SidebarGroupProps) {
  if (collapsed) {
    return (
      <div className="space-y-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={label}
          title={label}
          className={`w-full flex items-center justify-center p-3 rounded-xl transition border focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_rgba(46,191,244,0.22)] ${
            active || open
              ? "border-secondary/30 bg-accent/12 text-text-primary"
              : "border-transparent hover:border-border-secondary hover:bg-accent/10"
          }`}
        >
          <div className="text-accent">{icon}</div>
        </button>
        {open && <div className="space-y-1">{children}</div>}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`w-full flex items-center gap-3 p-3 rounded-xl transition border text-left focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_rgba(46,191,244,0.22)] ${
          active || open
            ? "border-secondary/30 bg-accent/12 text-text-primary shadow-sm"
            : "border-transparent hover:border-border-secondary hover:bg-accent/10 hover:text-text-primary"
        }`}
      >
        <div className="text-accent">{icon}</div>
        <span className="flex-1 whitespace-nowrap font-semibold">{label}</span>
        <ChevronDown
          size={16}
          className={`text-text-secondary transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="ml-3 space-y-1 border-l border-border-primary/70 pl-2">{children}</div>
      )}
    </div>
  );
}

function groupIdForPage(page: PageKey) {
  if (
    page === "cadastro-cliente" ||
    page === "cadastro-fornecedor" ||
    page === "cadastro-produto" ||
    page === "cupons" ||
    page === "conta-de-usuario"
  ) {
    return "cadastros";
  }
  if (page === "historico-vendas" || page === "relatorios" || page === "vendas") {
    return "operacao";
  }
  if (
    page === "fiscal" ||
    page === "pagamentos" ||
    page === "estoque" ||
    page === "caixa" ||
    page === "caixas-abertos" ||
    page === "sangria" ||
    page === "suprimento" ||
    page === "compras" ||
    page === "devolucoes" ||
    page === "crm-fidelidade" ||
    page === "omnichannel"
  ) {
    return "gestao";
  }
  if (page === "minha-empresa" || page === "sobre-pdv") {
    return "sistema";
  }
  return null;
}

type AppSidebarProps = {
  collapsed: boolean;
  onToggle: () => void;
  activePage: PageKey;
  onChangePage: (page: PageKey) => void;
  currentUserName: string;
  currentUserRole: string;
  currentUserPermission: string;
  currentUserAvatarUrl: string | null;
  onOpenProfile: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  onOpenSalesInNewTab: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
};

export default function AppSidebar({
  collapsed,
  onToggle,
  activePage,
  onChangePage,
  currentUserName,
  currentUserRole,
  currentUserPermission,
  currentUserAvatarUrl,
  onOpenProfile,
  onOpenSettings,
  onLogout,
  onOpenSalesInNewTab,
  mobileOpen,
  onCloseMobile,
}: AppSidebarProps) {
  const handleChangePage = (page: PageKey) => {
    onChangePage(page);
    onCloseMobile();
  };
  const allow = (page: PageKey) => canAccessPage(currentUserRole, page);

  const groups: NavGroup[] = [];

  const cadastros: NavChild[] = [];
  if (allow("cadastro-cliente")) {
    cadastros.push({
      key: "cadastro-cliente",
      label: "Cliente",
      icon: <UserRoundPlus size={18} />,
      active: activePage === "cadastro-cliente",
      onClick: () => handleChangePage("cadastro-cliente"),
    });
  }
  if (allow("cadastro-fornecedor")) {
    cadastros.push({
      key: "cadastro-fornecedor",
      label: "Fornecedor",
      icon: <Truck size={18} />,
      active: activePage === "cadastro-fornecedor",
      onClick: () => handleChangePage("cadastro-fornecedor"),
    });
  }
  if (allow("cadastro-produto")) {
    cadastros.push({
      key: "cadastro-produto",
      label: "Produto",
      icon: <Package size={18} />,
      active: activePage === "cadastro-produto",
      onClick: () => handleChangePage("cadastro-produto"),
    });
  }
  if (allow("cupons")) {
    cadastros.push({
      key: "cupons",
      label: "Cupons",
      icon: <Ticket size={18} />,
      active: activePage === "cupons",
      onClick: () => handleChangePage("cupons"),
    });
  }
  if (allow("conta-de-usuario")) {
    cadastros.push({
      key: "conta-de-usuario",
      label: "Contas de Usuários",
      icon: <UserCog size={18} />,
      active: activePage === "conta-de-usuario",
      onClick: () => handleChangePage("conta-de-usuario"),
    });
  }
  if (cadastros.length > 0) {
    groups.push({
      id: "cadastros",
      label: "Cadastros",
      icon: <ClipboardList size={20} />,
      children: cadastros,
    });
  }

  const operacao: NavChild[] = [];
  if (allow("historico-vendas")) {
    operacao.push({
      key: "historico-vendas",
      label: "Histórico de Vendas",
      icon: <History size={18} />,
      active: activePage === "historico-vendas",
      onClick: () => handleChangePage("historico-vendas"),
    });
  }
  if (allow("relatorios")) {
    operacao.push({
      key: "relatorios",
      label: "Relatórios",
      icon: <FileText size={18} />,
      active: activePage === "relatorios",
      onClick: () => handleChangePage("relatorios"),
    });
  }
  if (allow("vendas")) {
    operacao.push({
      key: "vendas",
      label: "Iniciar Vendas",
      icon: <ShoppingCart size={18} />,
      active: activePage === "vendas",
      onClick: onOpenSalesInNewTab,
    });
  }
  if (operacao.length > 0) {
    groups.push({
      id: "operacao",
      label: "Operação",
      icon: <ShoppingCart size={20} />,
      children: operacao,
    });
  }

  const gestao: NavChild[] = [];
  if (allow("fiscal")) {
    gestao.push({
      key: "fiscal",
      label: "Emitir nota",
      icon: <Receipt size={18} />,
      active: activePage === "fiscal",
      onClick: () => handleChangePage("fiscal"),
    });
  }
  if (allow("pagamentos")) {
    gestao.push({
      key: "pagamentos",
      label: "Pagamentos Integrados",
      icon: <CreditCard size={18} />,
      active: activePage === "pagamentos",
      onClick: () => handleChangePage("pagamentos"),
    });
  }
  if (allow("estoque")) {
    gestao.push({
      key: "estoque",
      label: "Estoque e Inventário",
      icon: <PackageCheck size={18} />,
      active: activePage === "estoque",
      onClick: () => handleChangePage("estoque"),
    });
  }
  if (allow("caixa")) {
    gestao.push({
      key: "caixa",
      label: "Abertura e Fechamento",
      icon: <Landmark size={18} />,
      active: activePage === "caixa",
      onClick: () => handleChangePage("caixa"),
    });
  }
  if (allow("caixas-abertos")) {
    gestao.push({
      key: "caixas-abertos",
      label: "Caixas abertos",
      icon: <Wallet size={18} />,
      active: activePage === "caixas-abertos",
      onClick: () => handleChangePage("caixas-abertos"),
    });
  }
  if (allow("suprimento")) {
    gestao.push({
      key: "suprimento",
      label: "Suprimento",
      icon: <ArrowDownToLine size={18} />,
      active: activePage === "suprimento",
      onClick: () => handleChangePage("suprimento"),
    });
  }
  if (allow("sangria")) {
    gestao.push({
      key: "sangria",
      label: "Sangria",
      icon: <ArrowUpFromLine size={18} />,
      active: activePage === "sangria",
      onClick: () => handleChangePage("sangria"),
    });
  }
  if (allow("compras")) {
    gestao.push({
      key: "compras",
      label: "Compras e Reposição",
      icon: <BadgeDollarSign size={18} />,
      active: activePage === "compras",
      onClick: () => handleChangePage("compras"),
    });
  }
  if (allow("devolucoes")) {
    gestao.push({
      key: "devolucoes",
      label: "Trocas e Devoluções",
      icon: <Repeat2 size={18} />,
      active: activePage === "devolucoes",
      onClick: () => handleChangePage("devolucoes"),
    });
  }
  if (allow("crm-fidelidade")) {
    gestao.push({
      key: "crm-fidelidade",
      label: "CRM e Fidelidade",
      icon: <UsersRound size={18} />,
      active: activePage === "crm-fidelidade",
      onClick: () => handleChangePage("crm-fidelidade"),
    });
  }
  if (allow("omnichannel")) {
    gestao.push({
      key: "omnichannel",
      label: "Omnichannel",
      icon: <Store size={18} />,
      active: activePage === "omnichannel",
      onClick: () => handleChangePage("omnichannel"),
    });
  }
  if (gestao.length > 0) {
    const onlyCash =
      (allow("caixa") || allow("sangria") || allow("suprimento") || allow("caixas-abertos")) &&
      !allow("fiscal") &&
      !allow("pagamentos") &&
      !allow("estoque") &&
      !allow("compras") &&
      !allow("devolucoes") &&
      !allow("crm-fidelidade") &&
      !allow("omnichannel");
    groups.push({
      id: "gestao",
      label: onlyCash ? "Caixa" : "Gestão Avançada",
      icon: <Landmark size={20} />,
      children: gestao,
    });
  }

  const sistema: NavChild[] = [];
  if (allow("minha-empresa")) {
    sistema.push({
      key: "minha-empresa",
      label: "Minha Empresa",
      icon: <Building2 size={18} />,
      active: activePage === "minha-empresa",
      onClick: () => handleChangePage("minha-empresa"),
    });
  }
  if (allow("sobre-pdv")) {
    sistema.push({
      key: "sobre-pdv",
      label: "Sobre PDV",
      icon: <Info size={18} />,
      active: activePage === "sobre-pdv",
      onClick: () => handleChangePage("sobre-pdv"),
    });
  }
  if (sistema.length > 0) {
    groups.push({
      id: "sistema",
      label: "Sistema",
      icon: <Settings2 size={20} />,
      children: sistema,
    });
  }

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const groupId = groupIdForPage(activePage);
    if (!groupId) return;
    setOpenGroups((current) =>
      current[groupId] ? current : { ...current, [groupId]: true },
    );
  }, [activePage]);

  const toggleGroup = (id: string) => {
    if (collapsed) onToggle();
    setOpenGroups((current) => ({ ...current, [id]: !current[id] }));
  };

  return (
    <>
      <aside
        className={`fixed top-0 left-0 z-layer-sidebar h-screen bg-bg-light border-r border-border-primary shadow-sm transition-all duration-300 flex flex-col justify-between ${
          collapsed ? "w-20" : "w-72"
        } ${mobileOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0 lg:static`}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between gap-2 p-4 border-b border-border-primary">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <BrandLogo className="h-10 w-10 shrink-0" />
              {!collapsed && (
                <div className="min-w-0 flex-1">
                  <BrandWordmark className="h-10 w-full" />
                  <AppVersionLabel className="mt-0.5 block truncate text-[11px] font-medium text-text-secondary" />
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <div className="hidden lg:block">
                <LowStockBell placement="beside" />
              </div>
              <button
                type="button"
                onClick={onToggle}
                aria-label={collapsed ? "Expandir menu lateral" : "Recolher menu lateral"}
                className="hidden lg:inline-flex p-2 rounded-lg hover:bg-accent/10 focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_rgba(46,191,244,0.22)]"
              >
                <Menu size={20} className="text-accent" />
              </button>

              <button
                type="button"
                onClick={onCloseMobile}
                className="p-2 rounded-lg hover:bg-accent/10 lg:hidden focus-visible:outline-none focus-visible:shadow-[0_0_0_3px_rgba(46,191,244,0.22)]"
                aria-label="Fechar menu"
              >
                <Menu size={20} className="text-accent" />
              </button>
            </div>
          </div>

          <nav className="flex-1 min-h-0 space-y-2 overflow-y-auto overflow-x-hidden px-2 py-3 text-sm font-medium">
            {allow("home") && (
              <SidebarItem
                icon={<House size={20} />}
                label="Home"
                active={activePage === "home"}
                collapsed={collapsed}
                onClick={() => handleChangePage("home")}
              />
            )}

            {groups.map((group) => {
              const open = Boolean(openGroups[group.id]);
              const active = group.children.some((child) => child.active);
              return (
                <SidebarGroup
                  key={group.id}
                  label={group.label}
                  icon={group.icon}
                  open={open}
                  active={active}
                  collapsed={collapsed}
                  onToggle={() => toggleGroup(group.id)}
                >
                  {group.children.map((child) => (
                    <SidebarItem
                      key={child.key}
                      icon={child.icon}
                      label={child.label}
                      active={child.active}
                      collapsed={collapsed}
                      nested
                      onClick={child.onClick}
                    />
                  ))}
                </SidebarGroup>
              );
            })}
          </nav>
        </div>

        <div className="p-3 border-t border-border-primary">
          <UserMenu
            collapsed={collapsed}
            currentUserName={currentUserName}
            currentUserPermission={currentUserPermission}
            avatarUrl={currentUserAvatarUrl}
            onOpenProfile={() => {
              onOpenProfile();
              onCloseMobile();
            }}
            onOpenSettings={() => {
              onOpenSettings();
              onCloseMobile();
            }}
            onOpenCompany={
              allow("minha-empresa") ? () => handleChangePage("minha-empresa") : undefined
            }
            onOpenAbout={allow("sobre-pdv") ? () => handleChangePage("sobre-pdv") : undefined}
            onLogout={() => {
              onLogout();
              onCloseMobile();
            }}
          />
        </div>
      </aside>
    </>
  );
}
