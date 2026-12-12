part 'support_button.dart';

class OrdersPage extends StatelessWidget { const OrdersPage({super.key}); Widget build(BuildContext c) => Container(); }
class OrderDetailsPage extends StatelessWidget { final String id; const OrderDetailsPage({super.key, required this.id}); Widget build(BuildContext c) => Container(); }
class SupportPage extends StatelessWidget { const SupportPage({super.key}); Widget build(BuildContext c) => Container(); }

// Code of the library that is not a widget: which of its three pages runs it, the source does not say.
class OrdersCubit {
  void onError(BuildContext context, Object error) {
    context.go('/support');
  }
}
