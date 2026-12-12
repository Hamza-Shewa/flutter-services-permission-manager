import '../nav.dart';
import '../links.dart';
class HomePage extends StatelessWidget {
  final AuthNavigator auth;
  final Door door;
  const HomePage({super.key, required this.auth, required this.door});
  Widget build(BuildContext context) {
    final shop = ShopNavigator(GoRouter.of(context));
    return Column(children: [
      TextButton(onPressed: () => auth.open(), child: Text('a')),
      TextButton(onPressed: () => shop.open(), child: Text('b')),
      TextButton(onPressed: () => door.open(), child: Text('c')),
      TextButton(onPressed: () => context.read<AuthNavigator>().open(), child: Text('d')),
      TextButton(onPressed: () => getIt<ShopNavigator>().open(), child: Text('e')),
      // Two extensions on BuildContext declare toOffers, and the page imports both: which one runs is not known.
      TextButton(onPressed: () => context.toOffers(), child: Text('f')),
    ]);
  }
}
class LoginPage extends StatelessWidget { const LoginPage({super.key}); Widget build(BuildContext c) => const _Body(); }
class CartPage extends StatelessWidget { const CartPage({super.key}); Widget build(BuildContext c) => Container(); }
class _Body extends StatelessWidget { const _Body(); Widget build(BuildContext context) => TextButton(onPressed: () => context.go('/home'), child: Text('h')); }
class ResultPage extends StatelessWidget { const ResultPage({super.key}); Widget build(BuildContext context) => TextButton(onPressed: () => context.go('/cart'), child: Text('r')); }
