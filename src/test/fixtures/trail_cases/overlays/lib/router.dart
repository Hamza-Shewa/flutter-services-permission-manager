import 'package:go_router/go_router.dart';
import 'pages.dart';

enum AppRoute {
  home,
  otp,
  verifyEmail,
  done,
  transfer;

  String get toPath => '/$name';
}

// AppRoute.otp is never declared: it is only the name sheets are shown under.
final router = GoRouter(routes: [
  GoRoute(path: AppRoute.home.toPath, builder: (c, s) => const HomePage()),
  GoRoute(path: AppRoute.verifyEmail.toPath, builder: (c, s) => const VerifyEmailPage()),
  GoRoute(path: AppRoute.done.toPath, builder: (c, s) => const DonePage()),
  GoRoute(path: AppRoute.transfer.toPath, builder: (c, s) => const TransferPage()),
]);
