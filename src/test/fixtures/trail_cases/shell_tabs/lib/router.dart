import 'package:go_router/go_router.dart';
import 'menu_page.dart';
import 'pages.dart';

final router = GoRouter(routes: [
  GoRoute(path: '/login', builder: (c, s) => const LoginPage()),
  StatefulShellRoute.indexedStack(
    pageBuilder: (context, state, shell) => NoTransitionPage(child: MenuPage(shell: shell)),
    branches: [
      StatefulShellBranch(routes: [
        GoRoute(path: '/accounts', builder: (c, s) => const AccountsPage()),
      ]),
      StatefulShellBranch(routes: [
        GoRoute(path: '/payments', builder: (c, s) => const PaymentsPage()),
      ]),
      StatefulShellBranch(routes: [
        GoRoute(path: '/finance', builder: (c, s) => const FinancePage()),
      ]),
    ],
  ),
  GoRoute(path: '/help', builder: (c, s) => const HelpPage()),
  GoRoute(path: '/unlock', builder: (c, s) => UnlockPage(shell: s.extra as StatefulNavigationShell)),
]);
